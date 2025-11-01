import express from "express";
import Message from "../models/Message.js";

const router = express.Router();

// Fetch unique contacts for a business number
router.get("/:businessNumber", async (req, res) => {
  const { businessNumber } = req.params;
  try {
    const contacts = await Message.distinct("chatWith", { businessNumber });
    res.json(contacts);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
