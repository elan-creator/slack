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

// ── helpers for analyze endpoint ─────────────────────────────────────────────

interface DocReference {
  title: string;
  url: string;
  keyExcerpt: string;
}

interface SlackReference {
  ts: string;
  text: string;
  user: string;
  channelId: string;
  channelName: string;
  permalink: string;
}

interface AnalysisResult {
  problemAnalysis: string;
  docReferences: DocReference[];
  hasReferences: boolean;
  escalationSuggestion: string;
}

async function getStructuredAnalysis(inquiry: { title: string; content: string }): Promise<AnalysisResult> {
  const systemPrompt = `당신은 모인게이지(Moingage) CS 전문가 어시스턴트입니다.
모인게이지는 대한민국 부동산/모기지 관련 핀테크 플랫폼으로, 대출 신청·심사·관리 등의 서비스를 제공합니다.
공식 개발자 문서 기본 URL: https://docs.moingage.com

고객 문의를 분석하여 다음 JSON 형식으로만 응답하세요 (JSON 외 텍스트 없이):
{
  "problemAnalysis": "CSM(비개발자)도 이해할 수 있게 고객 문제를 설명. 어떤 상황인지, 왜 이런 일이 발생하는지, 어디서 어떻게 접근해야 하는지 구체적으로 250자 이상 서술.",
  "docReferences": [
    {
      "title": "문서 섹션 제목",
      "url": "https://docs.moingage.com/관련-경로",
      "keyExcerpt": "이 문서에서 특히 확인해야 할 내용이나 포인트를 2~3문장으로 구체적으로 요약"
    }
  ],
  "hasReferences": true,
  "escalationSuggestion": "hasReferences가 false일 때 모인게이지 본사(개발팀/기술지원팀)에 Slack이나 이메일로 이렇게 문의하세요: 구체적 문의 방법, 포함해야 할 정보, 예시 메시지 형태로 안내"
}

docReferences는 문의 내용과 직접 관련된 것 1~3개만 포함. 관련 없는 문서는 넣지 마세요.
만약 관련 공식 문서를 특정하기 어렵다면 hasReferences를 false로 설정하세요.`;

  const userPrompt = `고객 문의 분석:
제목: ${inquiry.title}
내용: ${inquiry.content}`;

  const response = await openai.chat.completions.create({
    model: "gpt-5.2",
    max_completion_tokens: 4096,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    response_format: { type: "json_object" },
  });

  const raw = response.choices[0]?.message?.content || "{}";
  try {
    const parsed = JSON.parse(raw);
    return {
      problemAnalysis: parsed.problemAnalysis || "분석 결과를 가져오지 못했습니다.",
      docReferences: Array.isArray(parsed.docReferences) ? parsed.docReferences : [],
      hasReferences: Boolean(parsed.hasReferences),
      escalationSuggestion: parsed.escalationSuggestion || "",
    };
  } catch {
    return { problemAnalysis: raw, docReferences: [], hasReferences: false, escalationSuggestion: "" };
  }
}

async function searchSlackWithPermalinks(inquiry: { title: string; content: string }): Promise<SlackReference[]> {
  try {
    const slack = await getUncachableSlackClient();
    const keywords = inquiry.title
      .split(/\s+/)
      .filter((w) => w.length > 1)
      .slice(0, 5);

    const history = await slack.conversations.list({ limit: 50, types: "public_channel,private_channel" });
    const channels = history.channels || [];

    const results: SlackReference[] = [];

    for (const channel of channels.slice(0, 8)) {
      if (!channel.id) continue;
      try {
        const msgs = await slack.conversations.history({ channel: channel.id, limit: 200 });
        if (!msgs.messages) continue;

        const relevant = msgs.messages.filter((m) => {
          if (!m.text || m.subtype) return false;
          return keywords.some((kw) => m.text!.toLowerCase().includes(kw.toLowerCase()));
        });

        for (const m of relevant.slice(0, 3)) {
          let permalink = "";
          try {
            const pl = await slack.chat.getPermalink({ channel: channel.id!, message_ts: m.ts! });
            permalink = pl.permalink as string;
          } catch {
            // fallback: construct URL manually (requires workspace domain)
            permalink = "";
          }

          results.push({
            ts: m.ts || "",
            text: m.text || "",
            user: m.user || "unknown",
            channelId: channel.id!,
            channelName: channel.name || channel.id!,
            permalink,
          });
        }
      } catch (_) {}

      if (results.length >= 5) break;
    }

    return results.slice(0, 5);
  } catch (err) {
    console.error("Slack search error:", err);
    return [];
  }
}

// POST /cs/inquiries/:id/analyze (SSE streaming)
router.post("/cs/inquiries/:id/analyze", async (req, res) => {
  const id = parseInt(req.params.id);

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  try {
    const [inquiry] = await db.select().from(inquiriesTable).where(eq(inquiriesTable.id, id));
    if (!inquiry) {
      res.write(`data: ${JSON.stringify({ type: "error", message: "문의를 찾을 수 없습니다." })}\n\n`);
      res.end();
      return;
    }

    // Run AI analysis and Slack search in parallel
    const [analysisResult, slackRefs] = await Promise.all([
      getStructuredAnalysis({ title: inquiry.title, content: inquiry.content }),
      searchSlackWithPermalinks({ title: inquiry.title, content: inquiry.content }),
    ]);

    // Stream the problem analysis text
    const analysisText = analysisResult.problemAnalysis;
    const CHUNK = 6;
    for (let i = 0; i < analysisText.length; i += CHUNK) {
      const content = analysisText.slice(i, i + CHUNK);
      res.write(`data: ${JSON.stringify({ type: "analysis", content })}\n\n`);
      await new Promise((resolve) => setTimeout(resolve, 18));
    }

    // Determine final refs
    const hasRefs = slackRefs.length > 0 || analysisResult.docReferences.length > 0;

    const refsPayload = {
      type: "refs",
      docRefs: analysisResult.docReferences,
      slackRefs,
      hasRefs,
      escalation: hasRefs ? null : analysisResult.escalationSuggestion,
    };
    res.write(`data: ${JSON.stringify(refsPayload)}\n\n`);

    // Persist to DB
    await db
      .update(inquiriesTable)
      .set({
        problemAnalysis: analysisText,
        analysisRefs: JSON.stringify({
          docRefs: analysisResult.docReferences,
          slackRefs,
          hasRefs,
          escalation: hasRefs ? null : analysisResult.escalationSuggestion,
        }),
        updatedAt: new Date(),
      })
      .where(eq(inquiriesTable.id, id));

    res.write(`data: ${JSON.stringify({ type: "done" })}\n\n`);
    res.end();
  } catch (error) {
    console.error("Analyze error:", error);
    res.write(`data: ${JSON.stringify({ type: "error", message: "분석 중 오류가 발생했습니다." })}\n\n`);
    res.end();
  }
});

export default router;
