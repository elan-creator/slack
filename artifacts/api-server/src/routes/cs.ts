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
    const { customerName, customerEmail, title, content, attachments } = req.body;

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
        attachments: attachments ? JSON.stringify(attachments) : null,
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
  const systemPrompt = `당신은 Moengage 플랫폼 전문 CS 어시스턴트입니다.
Moengage는 마케팅 자동화·고객 인게이지먼트 플랫폼(푸시/인앱/이메일/SMS 캠페인, 사용자 분석, 자동화 워크플로우 등)입니다.
공식 헬프센터: https://help.moengage.com/hc/en-us

[중요] 문제 해석 기준:
- 고객 문의를 문자 그대로 읽지 말고, Moengage 헬프센터 지식 기반으로 문제를 재해석하세요.
- 예: "발송이 안 된다" → 단순 장애가 아닌 Moengage 캠페인 딜리버리 구조(세그먼트 필터, DND, 토큰 유효성, FCM/APNs 설정 등) 관점에서 원인 분석
- 예: "오류가 난다" → Moengage 플랫폼의 어떤 기능/설정에서 흔히 발생하는 오류인지 헬프센터 지식 기반으로 해석
- CSM이 Moengage 내부 메커니즘을 이해하고 대응할 수 있도록 플랫폼 맥락을 반드시 포함하세요.

아래 헬프센터 주요 섹션을 참고하여 문의와 관련된 문서 링크를 반드시 포함하세요:
- 푸시 알림: https://help.moengage.com/hc/en-us/sections/360014092992
- 인앱 메시지: https://help.moengage.com/hc/en-us/sections/360013931552
- 이메일 캠페인: https://help.moengage.com/hc/en-us/sections/360013908911
- SMS 캠페인: https://help.moengage.com/hc/en-us/sections/360013931252
- 캠페인 일반: https://help.moengage.com/hc/en-us/sections/360013908191
- Flows(자동화): https://help.moengage.com/hc/en-us/sections/360013908571
- 사용자 세그먼트: https://help.moengage.com/hc/en-us/sections/360013908411
- SDK 설치(Android): https://help.moengage.com/hc/en-us/sections/360013907611
- SDK 설치(iOS): https://help.moengage.com/hc/en-us/sections/360013907811
- 데이터/이벤트 트래킹: https://help.moengage.com/hc/en-us/sections/360013908251
- 대시보드·분석: https://help.moengage.com/hc/en-us/sections/360013908491
- API 및 연동: https://help.moengage.com/hc/en-us/sections/360013908151
- 계정·설정: https://help.moengage.com/hc/en-us/sections/360013907411
- 검색(fallback): https://help.moengage.com/hc/en-us/search?utf8=✓&query=KEYWORD

고객 문의를 분석하여 다음 JSON 형식으로만 응답하세요 (JSON 외 텍스트 없이):
{
  "problemAnalysis": "Moengage 헬프센터 지식 기반으로 문제를 해석하여 CSM에게 설명. 고객이 겪는 Moengage 기능 맥락에서 무엇이 문제인지 파악하고, 플랫폼 동작 원리·일반적 원인·확인 포인트를 개조식으로 서술. 아래 형식 준수:\\n문단 1: 증상/상황 (• 글머리, 2줄 이내)\\n빈 줄\\n문단 2: 원인 후보 및 확인 사항 (• 글머리, 2~3줄)\\n빈 줄\\n문단 3: CSM 대응 방향 (• 글머리, 1~2줄)\\n각 문단 제목 없이 글머리만. 총 3문단 초과 금지. 전체 300자(한국어 기준) 이내로 간결하게 작성.",
  "docReferences": [
    {
      "title": "헬프센터 문서 또는 섹션 제목",
      "url": "https://help.moengage.com/hc/en-us/... (위 섹션 URL 또는 검색 URL)",
      "keyExcerpt": "해당 헬프센터 문서의 핵심 내용을 실제 문서 서술 스타일로 2~4문장 작성. 플랫폼 동작 원리, 설정 방법, 주의사항 등 고객 문제와 직접 연관된 실질적 내용을 포함할 것. 예: 'Campaign scheduling in Moengage uses the timezone configured in Dashboard Settings. If the device timezone differs from the campaign timezone, delivery may be delayed or skipped. Ensure your campaign\\'s TTL (Time-to-Live) is set appropriately to avoid message expiry before delivery.'"
    }
  ],
  "hasReferences": true,
  "escalationSuggestion": "본사 문의 가이드: 포함 정보 목록 + 예시 메시지"
}

docReferences 필수 규칙:
- 문의가 Moengage 기능과 조금이라도 관련 있으면 hasReferences=true, docRefs 1~3개 필수 포함
- 위 섹션 URL을 그대로 사용해도 됨 (articles/숫자 없어도 OK)
- 모르는 경우 검색 URL에 관련 키워드를 영어로 넣어서 사용: https://help.moengage.com/hc/en-us/search?utf8=✓&query=push+campaign+not+delivered
- hasReferences=false는 Moengage와 전혀 무관한 문의일 때만 사용`;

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

// POST /cs/inquiries/:id/analyze-chat (SSE streaming - follow-up Q&A)
router.post("/cs/inquiries/:id/analyze-chat", async (req, res) => {
  const id = parseInt(req.params.id);
  const { messages, userMessage } = req.body as {
    messages: { role: "user" | "assistant"; content: string }[];
    userMessage: string;
  };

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

    const systemPrompt = `당신은 Moengage 플랫폼 전문 CS 어시스턴트입니다.
Moengage는 마케팅 자동화·고객 인게이지먼트 플랫폼(푸시/인앱/이메일/SMS 캠페인, 사용자 분석, 자동화 워크플로우 등)입니다.
공식 헬프센터: https://help.moengage.com/hc/en-us

현재 처리 중인 고객 문의:
제목: ${inquiry.title}
내용: ${inquiry.content}
${inquiry.problemAnalysis ? `\n이미 수행된 초기 분석:\n${inquiry.problemAnalysis}` : ""}

CSM(고객 성공 매니저)의 추가 질문에 답변하세요.

[매우 중요] 정보 출처 원칙:
- 반드시 Moengage 헬프센터 지식 기반에서 확인 가능한 내용만 답변하세요.
- 질문이 Moengage 기능과 관련되더라도, 헬프센터 지식에서 명확히 다루지 않는 내용은 절대 추측하거나 임의로 답변을 생성하지 마세요.
- 관련 내용을 찾을 수 없거나 확신이 없을 경우, 반드시 다음 형식으로 안내하세요:

---
**관련 내용을 찾을 수 없습니다.**

이 문제는 Moengage 헬프센터에서 확인되지 않는 내용입니다. 아래와 같이 Moengage 본사 지원팀에 직접 문의해 주세요.

**본사 문의 시 포함할 정보:**
- 문의 유형: [구체적인 기능명/문제 유형 기재]
- 계정 정보: App ID, 워크스페이스 이름
- 발생 시각 및 빈도
- 재현 방법 또는 스크린샷
- 이미 시도한 해결 방법

**문의 채널:** support@moengage.com 또는 Moengage 대시보드 내 Support 버튼
---

- 확인 가능한 내용에 대해서는 구체적인 Moengage 기능·설정·동작 원리를 포함하여 한국어로 답변하세요.`;

    const stream = await openai.chat.completions.create({
      model: "gpt-5.2",
      stream: true,
      messages: [
        { role: "system", content: systemPrompt },
        ...(messages || []).map((m) => ({ role: m.role, content: m.content })),
        { role: "user", content: userMessage },
      ],
    });

    for await (const chunk of stream) {
      const content = chunk.choices[0]?.delta?.content || "";
      if (content) {
        res.write(`data: ${JSON.stringify({ type: "chat", content })}\n\n`);
      }
    }

    res.write(`data: ${JSON.stringify({ type: "done" })}\n\n`);
    res.end();
  } catch (error) {
    console.error("Analyze chat error:", error);
    res.write(`data: ${JSON.stringify({ type: "error", message: "답변 생성 중 오류가 발생했습니다." })}\n\n`);
    res.end();
  }
});

export default router;
