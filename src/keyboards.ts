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

export const homeKeyboard = (language: "am" | "en"): InlineKeyboardMarkup =>
  language === "am"
    ? keyboard(
        [{ text: "🧩 አገልግሎቶች", callback_data: "menu:services", style: "primary" }, { text: "💰 ዋጋ ፓኬጆች", callback_data: "menu:pricing", style: "success" }],
        [{ text: "🏆 ፖርትፎሊዮ", callback_data: "menu:portfolio" }],
        [{ text: "📝 ትዕዛዝ ይስጡ", callback_data: "menu:order", style: "success" }, { text: "📦 ትዕዛዝ ይከታተሉ", callback_data: "menu:track" }],
        [{ text: "🤖 AI ረዳት", callback_data: "menu:assistant" }, { text: "📞 Support", callback_data: "menu:contact" }],
        [{ text: "🌍 Language / ቋንቋ", callback_data: "menu:language" }],
      )
    : keyboard(
        [{ text: "🧩 Services", callback_data: "menu:services", style: "primary" }, { text: "💰 Website pricing", callback_data: "menu:pricing", style: "success" }],
        [{ text: "🏆 Portfolio", callback_data: "menu:portfolio" }],
        [{ text: "📝 Place an order", callback_data: "menu:order", style: "success" }, { text: "📦 Track order", callback_data: "menu:track" }],
        [{ text: "🤖 AI assistant", callback_data: "menu:assistant" }, { text: "📞 Contact", callback_data: "menu:contact" }],
        [{ text: "🌍 Language", callback_data: "menu:language" }],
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
