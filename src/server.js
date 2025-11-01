import express from "express";
import mongoose from "mongoose";
import bodyParser from "body-parser";
import axios from "axios";
import path from "path";
import { fileURLToPath } from "url";
import http from "http";
import { Server } from "socket.io";
import crypto from "crypto";
import { PORT, MONGO_URI, APP_ID, APP_SECRET, REDIRECT_URI, VERIFY_TOKEN, CONFIG_ID } from "./config.js";
import Business from "./models/Business.js";
import Message from "./models/Message.js";
import messagesRoute from "./routes/messages.js";
import contactsRoute from "./routes/contacts.js";

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
app.use(express.static(path.join(__dirname, "../public")));
app.use(bodyParser.json());

// --- MongoDB ---
mongoose.connect(MONGO_URI)
  .then(() => console.log("✅ MongoDB connected"))
  .catch(err => console.error(err));

// --- authorize route ---
app.post("/authorize", (req, res) => {
  // Generate a random state for CSRF protection
  const state = crypto.randomBytes(16).toString("hex");

  // You can store state in memory or DB for verification
  // Example: app.locals.oauthStates = {}; app.locals.oauthStates[state] = true;
  app.locals.oauthStates = app.locals.oauthStates || {};
  app.locals.oauthStates[state] = Date.now(); // store timestamp

  const oauthUrl = `https://www.facebook.com/v24.0/dialog/oauth?client_id=${APP_ID}&response_type=code&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&scope=whatsapp_business_management,whatsapp_business_messaging,business_management&state=${state}&config_id${CONFIG_ID}`;
  
  res.json({ url: oauthUrl });
});


// --- /auth/callback route ---
app.get("/auth/callback", async (req, res) => {
  const { code, state, error, error_description } = req.query;

  if (error) return res.status(400).send(`OAuth error: ${error_description || error}`);
  if (!code) return res.status(400).send("Missing authorization code.");

  // Validate state (for CSRF protection)
  if (!state || !app.locals.oauthStates?.[state]) {
    return res.status(400).send("Invalid or expired state.");
  }
  delete app.locals.oauthStates[state];

  try {
    // Step 1: Get short-lived access token
    const tokenRes = await axios.get("https://graph.facebook.com/v24.0/oauth/access_token", {
      params: { client_id: APP_ID, redirect_uri: REDIRECT_URI, client_secret: APP_SECRET, code }
    });
    const shortToken = tokenRes.data.access_token;

    // Step 2: Exchange for long-lived token
    const longTokenRes = await axios.get("https://graph.facebook.com/v24.0/oauth/access_token", {
      params: { grant_type: "fb_exchange_token", client_id: APP_ID, client_secret: APP_SECRET, fb_exchange_token: shortToken }
    });
    const longToken = longTokenRes.data.access_token;

    // Step 3: Get user's businesses
    const businessRes = await axios.get("https://graph.facebook.com/v24.0/me/businesses", {
      params: { access_token: longToken }
    });
    const businesses = businessRes.data.data || [];
    console.log(businesses)
    if (!businesses.length) return res.status(403).send("No Business Accounts found for this user.");

    const businessId = businesses[businesses.length-1].id; // choose the last business, or let user select
    console.log(businessId)
    // Step 4: Get WhatsApp Business Accounts (WABA) for the business
    const wabaRes = await axios.get(`https://graph.facebook.com/v24.0/${businessId}/owned_whatsapp_business_accounts`, {
      params: { access_token: longToken }
    });
    if (!wabaRes.data.data?.length) return res.status(403).send("No WhatsApp Business Account linked to this business.");

    const wabaId = wabaRes.data.data[0].id;

    // Step 5: Get phone numbers for the WABA
    const phoneRes = await axios.get(`https://graph.facebook.com/v24.0/${wabaId}/phone_numbers`, {
      params: { access_token: longToken }
    });
    const phoneData = phoneRes.data.data?.[0];
    const wabaNumber = phoneData?.display_phone_number || phoneData?.verified_name || "unknown_number";
    const phoneNumberId = phoneData?.id;

    // Step 6: Save to database
    const meRes = await axios.get("https://graph.facebook.com/v24.0/me", {
      params: { access_token: longToken }
    });
    const fbUserId = meRes.data.id;

    await Business.findOneAndUpdate(
      { wabaId },
      { number: wabaNumber, wabaId, phoneNumberId, accessToken: longToken, fbUserId },
      { upsert: true }
    );

    // Step 7: Redirect to chat
    res.redirect(`/chat.html?businessNumber=${encodeURIComponent(wabaNumber)}`);
  } catch (err) {
    console.error("❌ OAuth failed:", err.response?.data || err.message || err);
    res.status(500).send("Authorization failed. Please try again.");
  }
});


// --- Webhook ---
app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  if (mode && token && token === VERIFY_TOKEN) res.status(200).send(challenge);
  else res.sendStatus(403);
});

app.post("/webhook", async (req, res) => {
  const body = req.body;

  if (body.object === "whatsapp_business_account") {
    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        const value = change.value || {};
        const businessNumber = value.metadata?.display_phone_number;

        if (value.messages) {
          for (const msg of value.messages) {
            const chatWith = msg.from === businessNumber ? msg.to : msg.from;
            const messageDoc = await Message.create({
              businessNumber,
              chatWith,
              from: msg.from,
              to: msg.to,
              type: msg.type,
              body: msg.text?.body || "",
              timestamp: new Date(Number(msg.timestamp) * 1000)
            });

            io.emit(`new-message-${businessNumber}-${chatWith}`, messageDoc);
          }
        }
      }
    }
  }
  res.sendStatus(200);
});

// --- API Routes ---
app.use("/chat", messagesRoute);
app.use("/contacts", contactsRoute);

// --- Send message ---
app.post("/send-message", async (req, res) => {
  const { businessNumber, to, text } = req.body;
  try {
    const business = await Business.findOne({ number: businessNumber });
    if (!business) return res.status(404).json({ error: "Business not found" });

    let payload = { 
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "text",
      text: { body: text } };
    
    const response = await axios.post(
      `https://graph.facebook.com/v24.0/${business.phoneNumberId}/messages`,
      payload,
      { headers: { Authorization: `Bearer ${business.accessToken}` } }
    );

    await Message.create({
      businessNumber,
      chatWith: to,
      from: businessNumber,
      to,
      type: "text",
      body: text,
      timestamp: new Date(),
      meta: { id: response.data.messages?.[0]?.id || null }
    });

    res.json({ success: true, fbResponse: response.data });
  } catch (err) {
    console.error("❌ Failed to send message:", err.response?.data || err.message || err);
    res.status(500).json({ error: "Failed to send message", fbError: err.response?.data || null });
  }
});

// --- Socket.IO connection ---
io.on("connection", (socket) => {
  console.log("💬 Client connected:", socket.id);
});

server.listen(PORT, () => console.log(`🚀 Server running at http://localhost:${PORT}`));
