import mongoose from "mongoose";

const BusinessSchema = new mongoose.Schema({
  number: String, // WABA number
  wabaId: String,
  phoneNumberId: String,
  accessToken: String,
  fbUserId: String, // Facebook user ID
});

export default mongoose.model("Business", BusinessSchema);
