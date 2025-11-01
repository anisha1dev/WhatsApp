import express from "express";
import Message from "../models/Message.js";

const router = express.Router();

// Get all messages between business and a contact
router.get("/:businessNumber/:contactNumber", async (req, res) => {
  const { businessNumber, contactNumber } = req.params;
  try {
    const messages = await Message.find({
      businessNumber,
      chatWith: contactNumber
    }).sort({ timestamp: 1 });
    res.json(messages);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
