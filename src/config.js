import dotenv from "dotenv";
dotenv.config();

export const {
  PORT,
  MONGO_URI,
  APP_ID,
  APP_SECRET,
  REDIRECT_URI,
  VERIFY_TOKEN,
  CONFIG_ID
} = process.env;
