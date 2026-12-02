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
    style: button.style ?? (
      button.callback_data?.includes("cancel") || button.callback_data?.includes("reject")
        ? "danger"
        : button.callback_data?.includes("submit") || button.callback_data?.includes("accept")
          ? "success"
          : "primary"
    ) as ButtonStyle,
  }))),
});

export const homeKeyboard = (_language: "am" | "en"): InlineKeyboardMarkup =>
  keyboard(
    [
      { text: "📝 ORDER", callback_data: "menu:order", style: "success" },
      { text: "🏆 OUR JOB", callback_data: "menu:portfolio", style: "primary" },
    ],
    [
      { text: "💎 PRICE", callback_data: "menu:pricing", style: "success" },
      { text: "📞 CONTACT", callback_data: "menu:contact", style: "primary" },
    ],
  );

export const languageKeyboard = (): InlineKeyboardMarkup => keyboard(
  [{ text: "አማርኛ", callback_data: "lang:am", style: "primary" }, { text: "English", callback_data: "lang:en", style: "primary" }],
);

export const cancelKeyboard = (language: "am" | "en"): InlineKeyboardMarkup => keyboard([
  { text: language === "am" ? "✖ ሰርዝ" : "✖ Cancel", callback_data: "flow:cancel", style: "danger" },
]);

export const submitOrderKeyboard = (language: "am" | "en"): InlineKeyboardMarkup => keyboard(
  [{ text: language === "am" ? "✅ ትዕዛዝ ላክ" : "✅ Submit order", callback_data: "order:submit", style: "success" }],
  [{ text: language === "am" ? "አባሪዎችን ዝለል" : "Skip attachments", callback_data: "order:skipfiles" }],
  [{ text: language === "am" ? "✖ ሰርዝ" : "✖ Cancel", callback_data: "flow:cancel", style: "danger" }],
);
