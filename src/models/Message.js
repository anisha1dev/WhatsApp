import mongoose from "mongoose";

const MessageSchema = new mongoose.Schema({
  businessNumber: String,
  chatWith: String,
  from: String,
  to: String,
  type: String,
  body: String,
  timestamp: Date,
  meta: Object,
});

export default mongoose.model("Message", MessageSchema);
