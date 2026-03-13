import { Router, type IRouter } from "express";
import { db, inquiriesTable } from "@workspace/db";
import { eq, desc, count, like } from "drizzle-orm";
import OpenAI from "openai";
import { getUncachableSlackClient } from "../lib/slack.js";

const router: IRouter = Router();

const openai = new OpenAI({
  baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
  apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
});

// GET /cs/inquiries
router.get("/cs/inquiries", async (req, res) => {
  try {
    const page = parseInt(String(req.query.page || "1"));
    const limit = parseInt(String(req.query.limit || "20"));
    const status = req.query.status as string | undefined;
    const offset = (page - 1) * limit;

    let query = db
      .select()
      .from(inquiriesTable)
      .orderBy(desc(inquiriesTable.createdAt))
      .limit(limit)
      .offset(offset);

    let countQuery = db.select({ count: count() }).from(inquiriesTable);

    if (status) {
      query = query.where(eq(inquiriesTable.status, status)) as typeof query;
      countQuery = countQuery.where(
        eq(inquiriesTable.status, status),
      ) as typeof countQuery;
    }

    const [inquiries, [{ count: total }]] = await Promise.all([
      query,
      countQuery,
    ]);

    res.json({ inquiries, total: Number(total), page, limit });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "서버 오류가 발생했습니다." });
  }
});

// POST /cs/inquiries
router.post("/cs/inquiries", async (req, res) => {
  try {
    const { customerName, customerEmail, title, content } = req.body;

    if (!customerName || !title || !content) {
      return res
        .status(400)
        .json({ error: "고객명, 제목, 내용은 필수 항목입니다." });
    }

    const [inquiry] = await db
      .insert(inquiriesTable)
      .values({
        customerName,
        customerEmail: customerEmail || null,
        title,
        content,
        status: "pending",
      })
      .returning();

    res.status(201).json(inquiry);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "서버 오류가 발생했습니다." });
  }
});

// GET /cs/inquiries/:id
router.get("/cs/inquiries/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const [inquiry] = await db
      .select()
      .from(inquiriesTable)
      .where(eq(inquiriesTable.id, id));

    if (!inquiry) {
      return res.status(404).json({ error: "문의를 찾을 수 없습니다." });
    }

    res.json(inquiry);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "서버 오류가 발생했습니다." });
  }
});

// PATCH /cs/inquiries/:id
router.patch("/cs/inquiries/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { status, aiAnswer, slackReferences } = req.body;

    const updates: Record<string, any> = { updatedAt: new Date() };
    if (status !== undefined) updates.status = status;
    if (aiAnswer !== undefined) updates.aiAnswer = aiAnswer;
    if (slackReferences !== undefined)
      updates.slackReferences = slackReferences;

    const [updated] = await db
      .update(inquiriesTable)
      .set(updates)
      .where(eq(inquiriesTable.id, id))
      .returning();

    if (!updated) {
      return res.status(404).json({ error: "문의를 찾을 수 없습니다." });
    }

    res.json(updated);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "서버 오류가 발생했습니다." });
  }
});

// POST /cs/inquiries/:id/generate-answer (SSE streaming)
router.post("/cs/inquiries/:id/generate-answer", async (req, res) => {
  const id = parseInt(req.params.id);

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  try {
    const [inquiry] = await db
      .select()
      .from(inquiriesTable)
      .where(eq(inquiriesTable.id, id));

    if (!inquiry) {
      res.write(
        `data: ${JSON.stringify({ error: "문의를 찾을 수 없습니다." })}\n\n`,
      );
      res.end();
      return;
    }

    // Search Slack for related messages
    let slackMessages: any[] = [];
    try {
      const slack = await getUncachableSlackClient();
      const searchQuery = `${inquiry.title} ${inquiry.content.slice(0, 100)}`;

      // Search in conversation history
      const history = await slack.conversations.list({ limit: 50 });
      const channels = history.channels || [];

      for (const channel of channels.slice(0, 5)) {
        if (!channel.id) continue;
        try {
          const msgs = await slack.conversations.history({
            channel: channel.id,
            limit: 100,
          });
          if (msgs.messages) {
            const keywords = inquiry.title.split(" ").filter((w) => w.length > 1);
            const relevant = msgs.messages.filter((m) => {
              if (!m.text) return false;
              return keywords.some((kw) =>
                m.text!.toLowerCase().includes(kw.toLowerCase()),
              );
            });
            relevant.forEach((m) => {
              slackMessages.push({
                ts: m.ts,
                text: m.text,
                user: m.user || "unknown",
                channelId: channel.id,
                channelName: channel.name || channel.id,
              });
            });
          }
        } catch (_) {}
      }
      slackMessages = slackMessages.slice(0, 5);
    } catch (slackErr) {
      console.error("Slack search error:", slackErr);
    }

    const slackContext = slackMessages.length > 0
      ? `\n\n## 관련 슬랙 히스토리\n${slackMessages.map((m) => `- [${m.channelName}] ${m.text}`).join("\n")}`
      : "";

    const systemPrompt = `당신은 모인게이지(Moingaja)의 CS 전문가입니다. 고객의 문의에 대해 전문적이고 친절하게 답변을 작성해주세요.
답변은 한국어로 작성하고, 구체적이고 실용적인 내용을 포함해야 합니다.
공식 문서와 기존 처리 사례를 참조하여 정확한 정보를 제공해주세요.${slackContext}`;

    const userPrompt = `고객 문의:
제목: ${inquiry.title}
내용: ${inquiry.content}

위 문의에 대한 답변을 작성해주세요. 답변은 고객에게 직접 보낼 수 있는 형식으로 작성해주세요.`;

    let fullResponse = "";

    const stream = await openai.chat.completions.create({
      model: "gpt-5.2",
      max_completion_tokens: 8192,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      stream: true,
    });

    for await (const chunk of stream) {
      const content = chunk.choices[0]?.delta?.content;
      if (content) {
        fullResponse += content;
        res.write(`data: ${JSON.stringify({ content })}\n\n`);
      }
    }

    // Save the answer to DB
    await db
      .update(inquiriesTable)
      .set({
        aiAnswer: fullResponse,
        slackReferences: slackMessages.length > 0 ? JSON.stringify(slackMessages) : null,
        status: "in_progress",
        updatedAt: new Date(),
      })
      .where(eq(inquiriesTable.id, id));

    res.write(
      `data: ${JSON.stringify({ done: true, slackMessages })}\n\n`,
    );
    res.end();
  } catch (error) {
    console.error(error);
    res.write(
      `data: ${JSON.stringify({ error: "답변 생성 중 오류가 발생했습니다." })}\n\n`,
    );
    res.end();
  }
});

// POST /cs/inquiries/:id/save-answer
router.post("/cs/inquiries/:id/save-answer", async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { aiAnswer } = req.body;

    if (typeof aiAnswer !== "string") {
      return res.status(400).json({ error: "aiAnswer 필드가 필요합니다." });
    }

    const [updated] = await db
      .update(inquiriesTable)
      .set({ aiAnswer, updatedAt: new Date() })
      .where(eq(inquiriesTable.id, id))
      .returning();

    if (!updated) {
      return res.status(404).json({ error: "문의를 찾을 수 없습니다." });
    }

    res.json(updated);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "서버 오류가 발생했습니다." });
  }
});

// POST /cs/inquiries/:id/refine-answer (SSE streaming)
router.post("/cs/inquiries/:id/refine-answer", async (req, res) => {
  const id = parseInt(req.params.id);

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  try {
    const { instruction, currentAnswer } = req.body;

    if (!instruction || !currentAnswer) {
      res.write(`data: ${JSON.stringify({ error: "instruction과 currentAnswer가 필요합니다." })}\n\n`);
      res.end();
      return;
    }

    const [inquiry] = await db
      .select()
      .from(inquiriesTable)
      .where(eq(inquiriesTable.id, id));

    if (!inquiry) {
      res.write(`data: ${JSON.stringify({ error: "문의를 찾을 수 없습니다." })}\n\n`);
      res.end();
      return;
    }

    const systemPrompt = `당신은 모인게이지(Moingaja)의 CS 전문가입니다. 기존 답변 초안을 사용자의 지시에 따라 수정해주세요.
수정 시 원래 답변의 핵심 내용은 유지하되, 지시에 따라 개선하거나 변경해주세요.
수정된 답변만 출력하고, 설명이나 부가 설명은 포함하지 마세요.`;

    const userPrompt = `[원본 고객 문의]
제목: ${inquiry.title}
내용: ${inquiry.content}

[현재 답변 초안]
${currentAnswer}

[수정 지시]
${instruction}

위 지시에 따라 답변을 수정해주세요.`;

    let fullResponse = "";

    const stream = await openai.chat.completions.create({
      model: "gpt-5.2",
      max_completion_tokens: 8192,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      stream: true,
    });

    for await (const chunk of stream) {
      const content = chunk.choices[0]?.delta?.content;
      if (content) {
        fullResponse += content;
        res.write(`data: ${JSON.stringify({ content })}\n\n`);
      }
    }

    // Save the refined answer to DB
    await db
      .update(inquiriesTable)
      .set({ aiAnswer: fullResponse, updatedAt: new Date() })
      .where(eq(inquiriesTable.id, id));

    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    res.end();
  } catch (error) {
    console.error(error);
    res.write(`data: ${JSON.stringify({ error: "답변 수정 중 오류가 발생했습니다." })}\n\n`);
    res.end();
  }
});

export default router;
