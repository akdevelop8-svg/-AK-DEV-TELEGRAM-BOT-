import { handleSchedule } from "@vercel/schedules";
import { bot } from "../src/bot.js";
import { getPromotionContent, listDueGroupPromotions, markGroupPromotionPosted } from "../src/db.js";

export const POST = handleSchedule(async (metadata) => {
  console.log(`Running group promotions schedule ${metadata.name} at ${metadata.scheduledAt.toISOString()}`);
  const [content, dueGroups] = await Promise.all([getPromotionContent(), listDueGroupPromotions()]);
  if (!content || (!content.photo_file_id && !content.caption)) {
    console.log("No group promotion content is configured.");
    return;
  }

  for (const group of dueGroups) {
    try {
      if (content.photo_file_id) {
        await bot.api.sendPhoto(group.chat_id, content.photo_file_id, {
          caption: content.caption.slice(0, 1000) || undefined,
        });
      } else {
        await bot.api.sendMessage(group.chat_id, content.caption.slice(0, 4000));
      }
      await markGroupPromotionPosted(group.chat_id);
    } catch (error) {
      console.error(`Promotion post failed for group ${group.chat_id}:`, error);
    }
  }
});
