export type ButtonStyle = "primary" | "success" | "danger";
export interface InlineButton {
  text: string;
  callback_data?: string;
  url?: string;
  style?: ButtonStyle;
}
export interface InlineKeyboardMarkup {
  inline_keyboard: InlineButton[][];
}

export const keyboard = (...rows: InlineButton[][]): InlineKeyboardMarkup => ({
  inline_keyboard: rows.map((row) => row.map((button) => ({
    ...button,
    style: button.style ?? "primary",
  }))),
});

export const homeKeyboard = (_language: "am" | "en"): InlineKeyboardMarkup =>
  keyboard(
    [{ text: "🚀 ORDER NOW", callback_data: "menu:order", style: "success" }],
    [
      { text: "🏆 OUR JOB", callback_data: "menu:portfolio", style: "primary" },
      { text: "💎 PRICE", callback_data: "menu:pricing", style: "danger" },
    ],
    [
      { text: "🤖 AI ASSISTANT", callback_data: "menu:assistant", style: "success" },
      { text: "🎁 REFER & EARN", callback_data: "menu:referrals", style: "primary" },
    ],
    [
      { text: "🧩 AI BOT CREATOR", callback_data: "menu:bot_creator", style: "success" },
      { text: "🎨 IMAGE STUDIO", callback_data: "menu:image_studio", style: "primary" },
    ],
    [{ text: "📞 CONTACT", callback_data: "menu:contact", style: "danger" }],
  );

export const languageKeyboard = (): InlineKeyboardMarkup => keyboard(
  [{ text: "አማርኛ", callback_data: "lang:am", style: "primary" }, { text: "English", callback_data: "lang:en", style: "success" }],
);

export const cancelKeyboard = (language: "am" | "en"): InlineKeyboardMarkup => keyboard([
  { text: language === "am" ? "✖ ሰርዝ" : "✖ Cancel", callback_data: "flow:cancel", style: "danger" },
]);

export const submitOrderKeyboard = (language: "am" | "en"): InlineKeyboardMarkup => keyboard(
  [{ text: language === "am" ? "✅ ትዕዛዝ ላክ" : "✅ Submit order", callback_data: "order:submit", style: "success" }],
  [{ text: language === "am" ? "አባሪዎችን ዝለል" : "Skip attachments", callback_data: "order:skipfiles", style: "primary" }],
  [{ text: language === "am" ? "✖ ሰርዝ" : "✖ Cancel", callback_data: "flow:cancel", style: "danger" }],
);
