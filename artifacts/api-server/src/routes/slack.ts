import { Router, type IRouter } from "express";
import { getUncachableSlackClient } from "../lib/slack.js";

const router: IRouter = Router();

// GET /slack/channels
router.get("/slack/channels", async (_req, res) => {
  try {
    const slack = await getUncachableSlackClient();
    const result = await slack.conversations.list({ limit: 200 });
    const channels = (result.channels || []).map((ch) => ({
      id: ch.id,
      name: ch.name,
      isMember: ch.is_member || false,
    }));
    res.json(channels);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Slack 채널 목록을 가져오지 못했습니다." });
  }
});

// POST /slack/search
router.post("/slack/search", async (req, res) => {
  try {
    const { query, channelId, limit = 20 } = req.body;

    if (!query) {
      return res.status(400).json({ error: "검색어를 입력해주세요." });
    }

    const slack = await getUncachableSlackClient();
    const messages: any[] = [];

    if (channelId) {
      // Search in specific channel
      const history = await slack.conversations.history({
        channel: channelId,
        limit: 200,
      });

      const keywords = query
        .split(" ")
        .filter((w: string) => w.length > 1);
      const relevant = (history.messages || []).filter((m) => {
        if (!m.text) return false;
        return keywords.some((kw: string) =>
          m.text!.toLowerCase().includes(kw.toLowerCase()),
        );
      });

      relevant.slice(0, limit).forEach((m) => {
        messages.push({
          ts: m.ts,
          text: m.text,
          user: m.user || "unknown",
          channelId: channelId,
          channelName: channelId,
        });
      });
    } else {
      // Search across accessible channels
      const channelList = await slack.conversations.list({ limit: 50 });
      const channels = channelList.channels || [];

      for (const channel of channels.slice(0, 10)) {
        if (!channel.id) continue;
        try {
          const history = await slack.conversations.history({
            channel: channel.id,
            limit: 100,
          });

          const keywords = query
            .split(" ")
            .filter((w: string) => w.length > 1);
          const relevant = (history.messages || []).filter((m) => {
            if (!m.text) return false;
            return keywords.some((kw: string) =>
              m.text!.toLowerCase().includes(kw.toLowerCase()),
            );
          });

          relevant.forEach((m) => {
            messages.push({
              ts: m.ts,
              text: m.text,
              user: m.user || "unknown",
              channelId: channel.id,
              channelName: channel.name || channel.id,
            });
          });

          if (messages.length >= limit) break;
        } catch (_) {}
      }
    }

    res.json({ messages: messages.slice(0, limit), query });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Slack 검색 중 오류가 발생했습니다." });
  }
});

export default router;
