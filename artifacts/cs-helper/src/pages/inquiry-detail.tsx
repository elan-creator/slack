import { useState, useMemo, useEffect, useRef } from "react";
import { useParams, Link } from "wouter";
import {
  useGetInquiry,
  useUpdateInquiry,
  getGetInquiryQueryKey,
  InquiryStatus,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Button,
  Card,
  CardHeader,
  CardContent,
  Badge,
  Select,
  Skeleton,
} from "@/components/ui";
import { formatDate, toast } from "@/lib/utils";
import {
  ArrowLeft,
  User,
  Mail,
  Calendar,
  Sparkles,
  MessageSquare,
  ExternalLink,
  Bot,
  Pencil,
  Save,
  X,
  Wand2,
  RotateCcw,
  Copy,
  Search,
  BookOpen,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Link2,
  Paperclip,
  ZoomIn,
  SendHorizontal,
  Quote,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

interface Attachment {
  name: string;
  type: string;
  data: string;
}

interface DocRef {
  title: string;
  url: string;
  keyExcerpt: string;
}

interface SlackRef {
  ts: string;
  text: string;
  user: string;
  channelId: string;
  channelName: string;
  permalink: string;
}

interface AnalysisRefs {
  docRefs: DocRef[];
  slackRefs: SlackRef[];
  hasRefs: boolean;
  escalation: string | null;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

export default function InquiryDetail() {
  const { id } = useParams<{ id: string }>();
  const numericId = Number(id);
  const queryClient = useQueryClient();

  const { data: inquiry, isLoading, error } = useGetInquiry(numericId);
  const updateMutation = useUpdateInquiry();

  // ── 문제 분석 상태 ──────────────────────────────────────
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [streamedAnalysis, setStreamedAnalysis] = useState("");
  const [liveRefs, setLiveRefs] = useState<AnalysisRefs | null>(null);

  // ── 분석 채팅 상태 ──────────────────────────────────────
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [isChatting, setIsChatting] = useState(false);
  const chatBottomRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<HTMLTextAreaElement>(null);

  const savedRefs = useMemo<AnalysisRefs | null>(() => {
    if (liveRefs) return liveRefs;
    if (!inquiry?.analysisRefs) return null;
    try { return JSON.parse(inquiry.analysisRefs) as AnalysisRefs; } catch { return null; }
  }, [inquiry?.analysisRefs, liveRefs]);

  const displayAnalysis = streamedAnalysis || inquiry?.problemAnalysis || "";

  // ── AI 답변 상태 ────────────────────────────────────────
  const [isGenerating, setIsGenerating] = useState(false);
  const [streamedAnswer, setStreamedAnswer] = useState("");
  const [isEditing, setIsEditing] = useState(false);
  const [editedAnswer, setEditedAnswer] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [refineInstruction, setRefineInstruction] = useState("");
  const [isRefining, setIsRefining] = useState(false);
  const [refinedAnswer, setRefinedAnswer] = useState("");

  const displayAnswer = refinedAnswer || streamedAnswer || inquiry?.aiAnswer || "";
  const isStreaming = isGenerating || isRefining;

  // expand/collapse for escalation box
  const [escalationExpanded, setEscalationExpanded] = useState(false);

  // lightbox
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  // parsed attachments
  const parsedAttachments = useMemo<Attachment[]>(() => {
    if (!inquiry?.attachments) return [];
    try { return JSON.parse(inquiry.attachments) as Attachment[]; } catch { return []; }
  }, [inquiry?.attachments]);

  // 채팅 새 메시지 시 스크롤
  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages, isChatting]);

  // ── 문제 분석 실행 ───────────────────────────────────────
  const handleAnalyze = async () => {
    if (isAnalyzing) return;
    setIsAnalyzing(true);
    setStreamedAnalysis("");
    setLiveRefs(null);
    setChatMessages([]);

    try {
      const res = await fetch(`/api/cs/inquiries/${numericId}/analyze`, { method: "POST" });
      if (!res.body) throw new Error("No body");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const lines = decoder.decode(value, { stream: true }).split("\n");
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const raw = line.slice(6).trim();
          if (!raw) continue;
          try {
            const data = JSON.parse(raw);
            if (data.type === "analysis") {
              setStreamedAnalysis((prev) => prev + data.content);
            } else if (data.type === "refs") {
              setLiveRefs({ docRefs: data.docRefs, slackRefs: data.slackRefs, hasRefs: data.hasRefs, escalation: data.escalation });
              if (!data.hasRefs) setEscalationExpanded(true);
            } else if (data.type === "done") {
              toast.success("분석이 완료되었습니다.");
              queryClient.invalidateQueries({ queryKey: getGetInquiryQueryKey(numericId) });
            } else if (data.type === "error") {
              toast.error(data.message || "분석 중 오류가 발생했습니다.");
            }
          } catch {}
        }
      }
    } catch {
      toast.error("분석 중 오류가 발생했습니다.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  // ── 분석 채팅 전송 ──────────────────────────────────────
  const handleChatSend = async () => {
    const msg = chatInput.trim();
    if (!msg || isChatting) return;

    const userMsg: ChatMessage = { id: Date.now().toString(), role: "user", content: msg };
    const assistantId = (Date.now() + 1).toString();
    const assistantMsg: ChatMessage = { id: assistantId, role: "assistant", content: "" };

    setChatMessages((prev) => [...prev, userMsg, assistantMsg]);
    setChatInput("");
    setIsChatting(true);

    try {
      const historyForApi = chatMessages.map((m) => ({ role: m.role, content: m.content }));

      const res = await fetch(`/api/cs/inquiries/${numericId}/analyze-chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: historyForApi, userMessage: msg }),
      });
      if (!res.body) throw new Error("No body");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const lines = decoder.decode(value, { stream: true }).split("\n");
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const raw = line.slice(6).trim();
          if (!raw) continue;
          try {
            const data = JSON.parse(raw);
            if (data.type === "chat") {
              setChatMessages((prev) =>
                prev.map((m) => m.id === assistantId ? { ...m, content: m.content + data.content } : m)
              );
            } else if (data.type === "error") {
              toast.error(data.message || "오류가 발생했습니다.");
            }
          } catch {}
        }
      }
    } catch {
      toast.error("답변 생성 중 오류가 발생했습니다.");
      setChatMessages((prev) => prev.filter((m) => m.id !== assistantId));
    } finally {
      setIsChatting(false);
      chatInputRef.current?.focus();
    }
  };

  // ── AI 답변 생성 ─────────────────────────────────────────
  const handleGenerate = async () => {
    if (isGenerating) return;
    setIsGenerating(true);
    setStreamedAnswer("");
    setRefinedAnswer("");
    setIsEditing(false);
    try {
      const res = await fetch(`/api/cs/inquiries/${numericId}/generate-answer`, { method: "POST" });
      if (!res.body) throw new Error("No body");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const lines = decoder.decode(value, { stream: true }).split("\n");
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const raw = line.slice(6).trim();
          if (!raw) continue;
          try {
            const data = JSON.parse(raw);
            if (data.content) setStreamedAnswer((prev) => prev + data.content);
            if (data.done) { toast.success("AI 답변이 생성되었습니다."); queryClient.invalidateQueries({ queryKey: getGetInquiryQueryKey(numericId) }); }
            if (data.error) toast.error(data.error);
          } catch {}
        }
      }
    } catch { toast.error("답변 생성 중 오류가 발생했습니다."); }
    finally { setIsGenerating(false); }
  };

  // ── 답변 수정 ────────────────────────────────────────────
  const handleSave = async () => {
    if (!editedAnswer.trim()) return;
    setIsSaving(true);
    try {
      const res = await fetch(`/api/cs/inquiries/${numericId}/save-answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aiAnswer: editedAnswer }),
      });
      if (!res.ok) throw new Error();
      toast.success("답변이 저장되었습니다.");
      setIsEditing(false);
      setStreamedAnswer(editedAnswer);
      queryClient.invalidateQueries({ queryKey: getGetInquiryQueryKey(numericId) });
    } catch { toast.error("저장 중 오류가 발생했습니다."); }
    finally { setIsSaving(false); }
  };

  const handleRefine = async () => {
    if (isRefining || !refineInstruction.trim() || !displayAnswer) return;
    setIsRefining(true);
    setRefinedAnswer("");
    setIsEditing(false);
    try {
      const res = await fetch(`/api/cs/inquiries/${numericId}/refine-answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instruction: refineInstruction, currentAnswer: displayAnswer }),
      });
      if (!res.body) throw new Error();
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const lines = decoder.decode(value, { stream: true }).split("\n");
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const raw = line.slice(6).trim();
          if (!raw) continue;
          try {
            const data = JSON.parse(raw);
            if (data.content) setRefinedAnswer((prev) => prev + data.content);
            if (data.done) { toast.success("답변이 수정되었습니다."); setRefineInstruction(""); queryClient.invalidateQueries({ queryKey: getGetInquiryQueryKey(numericId) }); }
            if (data.error) toast.error(data.error);
          } catch {}
        }
      }
    } catch { toast.error("답변 수정 중 오류가 발생했습니다."); }
    finally { setIsRefining(false); }
  };

  const handleStatusChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newStatus = e.target.value as InquiryStatus;
    updateMutation.mutate({ id: numericId, data: { status: newStatus } }, {
      onSuccess: () => { toast.success("상태가 변경되었습니다."); queryClient.invalidateQueries({ queryKey: getGetInquiryQueryKey(numericId) }); },
    });
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text).then(() => toast.success("클립보드에 복사되었습니다."));
  };

  if (isLoading) return (
    <div className="space-y-4 p-2">
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-48 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
  if (error || !inquiry) return <div className="p-8 text-center text-red-500">문의를 찾을 수 없습니다.</div>;

  const hasAnalysis = Boolean(displayAnalysis || isAnalyzing);
  const refs = liveRefs ?? savedRefs;

  return (
    <div className="max-w-4xl mx-auto space-y-5 animate-in fade-in duration-300">
      {/* ── Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <Link href="/">
            <Button variant="ghost" size="icon" className="shrink-0 text-slate-500 mt-1">
              <ArrowLeft className="w-5 h-5" />
            </Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold font-display leading-tight">{inquiry.title}</h1>
            <div className="flex items-center gap-3 text-sm text-slate-500 mt-1.5 flex-wrap">
              <span className="flex items-center gap-1"><User className="w-3.5 h-3.5" />{inquiry.customerName}</span>
              {inquiry.customerEmail && <span className="flex items-center gap-1"><Mail className="w-3.5 h-3.5" />{inquiry.customerEmail}</span>}
              <span className="flex items-center gap-1"><Calendar className="w-3.5 h-3.5" />{formatDate(inquiry.createdAt)}</span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <Badge status={inquiry.status} className="text-sm px-3 py-1.5" />
          <Select value={inquiry.status} onChange={handleStatusChange} className="w-40 bg-white" disabled={updateMutation.isPending}>
            <option value="pending">접수 대기</option>
            <option value="in_progress">처리 중</option>
            <option value="resolved">완료</option>
          </Select>
        </div>
      </div>

      {/* ── 문의 내용 ── */}
      <Card className="bg-white">
        <CardHeader>
          <h3 className="text-base font-semibold flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-primary" />
            문의 내용
          </h3>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="whitespace-pre-wrap text-slate-700 leading-relaxed bg-slate-50 p-5 rounded-xl border border-border/50 text-sm">
            {inquiry.content}
          </div>
          {parsedAttachments.length > 0 && (
            <div>
              <div className="flex items-center gap-1.5 mb-2 text-xs font-medium text-slate-500">
                <Paperclip className="w-3.5 h-3.5" />
                첨부 이미지 {parsedAttachments.length}장
              </div>
              <div className="flex flex-wrap gap-2">
                {parsedAttachments.map((att, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setLightboxSrc(att.data)}
                    className="group relative w-24 h-24 rounded-xl overflow-hidden border border-border shadow-sm hover:shadow-md hover:border-primary/40 transition-all"
                  >
                    <img src={att.data} alt={att.name} className="w-full h-full object-cover" />
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition-colors flex items-center justify-center">
                      <ZoomIn className="w-5 h-5 text-white opacity-0 group-hover:opacity-100 transition-opacity drop-shadow" />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Lightbox */}
      <AnimatePresence>
        {lightboxSrc && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
            onClick={() => setLightboxSrc(null)}
          >
            <motion.img
              initial={{ scale: 0.9 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0.9 }}
              src={lightboxSrc}
              alt="첨부 이미지"
              className="max-w-full max-h-full rounded-xl shadow-2xl object-contain"
              onClick={(e) => e.stopPropagation()}
            />
            <button
              onClick={() => setLightboxSrc(null)}
              className="absolute top-4 right-4 w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ══════════════════════════════════════════════════════════
          PRIMARY FEATURE: 문제 분석 & 참조 자료
      ══════════════════════════════════════════════════════════ */}
      <Card className="relative overflow-hidden border-sky-200/80 shadow-lg shadow-sky-100/40">
        <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-sky-500 to-indigo-500" />
        <CardHeader className="bg-gradient-to-br from-sky-50/60 to-white">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="text-lg font-semibold flex items-center gap-2 text-sky-900">
              <Search className="w-5 h-5 text-sky-500" />
              문제 분석 &amp; 참조 자료
            </h3>
            <div className="flex items-center gap-2">
              {hasAnalysis && !isAnalyzing && (
                <Button size="sm" variant="outline" onClick={handleAnalyze} className="text-slate-600 h-9 px-3 border-sky-200">
                  <RotateCcw className="w-3.5 h-3.5 mr-1.5" />재분석
                </Button>
              )}
              {!hasAnalysis && !isAnalyzing && (
                <Button size="sm" onClick={handleAnalyze} className="bg-sky-600 hover:bg-sky-700 h-9 px-4">
                  <Search className="w-4 h-4 mr-2" />문제 분석하기
                </Button>
              )}
              {isAnalyzing && (
                <div className="flex items-center gap-2 text-sm text-sky-700 font-medium">
                  <span className="w-2 h-2 rounded-full bg-sky-500 animate-pulse" />
                  분석 중...
                </div>
              )}
            </div>
          </div>
          <p className="text-xs text-slate-500 mt-1">공식 문서와 Slack 히스토리를 탐색하여 CSM이 참조할 자료를 찾아드립니다.</p>
        </CardHeader>

        <AnimatePresence>
          {!hasAnalysis && !isAnalyzing && (
            <CardContent>
              <div className="flex flex-col items-center justify-center py-10 text-center gap-3">
                <div className="w-14 h-14 rounded-2xl bg-sky-50 border border-sky-100 flex items-center justify-center">
                  <Search className="w-7 h-7 text-sky-400" />
                </div>
                <div>
                  <p className="font-medium text-slate-700">문제 분석을 시작해보세요</p>
                  <p className="text-sm text-muted-foreground mt-1 max-w-xs">
                    AI가 고객 문의를 해석하고, 공식 문서와 Slack 대화에서 관련 참조 자료를 찾아드립니다.
                  </p>
                </div>
              </div>
            </CardContent>
          )}

          {(hasAnalysis || isAnalyzing) && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="divide-y divide-border/50">

              {/* ① 문제 해석 */}
              <CardContent className="pt-5 pb-5">
                <div className="flex items-center gap-2 mb-3">
                  <div className="w-6 h-6 rounded-full bg-sky-100 flex items-center justify-center shrink-0">
                    <span className="text-xs font-bold text-sky-700">1</span>
                  </div>
                  <h4 className="font-semibold text-sm text-slate-800">문제 해석 (CSM용)</h4>
                </div>
                <div className="bg-sky-50/60 rounded-xl border border-sky-100 p-4 text-sm text-slate-700 leading-relaxed whitespace-pre-wrap min-h-[60px]">
                  {displayAnalysis}
                  {isAnalyzing && !refs && (
                    <span className="inline-block w-2 h-4 ml-1 bg-sky-500 animate-pulse rounded-sm" />
                  )}
                </div>

                {/* ── 채팅 영역 ── */}
                {displayAnalysis && !isAnalyzing && (
                  <div className="mt-4">
                    <div className="flex items-center gap-2 mb-3">
                      <MessageSquare className="w-3.5 h-3.5 text-sky-500" />
                      <span className="text-xs font-semibold text-sky-700">추가 질문하기</span>
                      <span className="text-xs text-slate-400">— 분석 내용에 대해 더 궁금한 점을 물어보세요</span>
                    </div>

                    {/* 채팅 메시지 목록 */}
                    {chatMessages.length > 0 && (
                      <div className="mb-3 space-y-3 max-h-[420px] overflow-y-auto pr-1">
                        {chatMessages.map((msg) => (
                          <motion.div
                            key={msg.id}
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            className={`flex gap-2.5 ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                          >
                            {msg.role === "assistant" && (
                              <div className="w-7 h-7 rounded-full bg-sky-100 border border-sky-200 flex items-center justify-center shrink-0 mt-0.5">
                                <Bot className="w-4 h-4 text-sky-600" />
                              </div>
                            )}
                            <div
                              className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                                msg.role === "user"
                                  ? "bg-sky-600 text-white rounded-br-sm"
                                  : "bg-white border border-sky-100 text-slate-700 rounded-bl-sm shadow-sm"
                              }`}
                            >
                              {msg.content}
                              {isChatting && msg.role === "assistant" && msg.content === "" && (
                                <span className="flex gap-1 py-1">
                                  <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce" style={{ animationDelay: "0ms" }} />
                                  <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce" style={{ animationDelay: "150ms" }} />
                                  <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce" style={{ animationDelay: "300ms" }} />
                                </span>
                              )}
                              {isChatting && msg.role === "assistant" && msg.content !== "" && (
                                <span className="inline-block w-1.5 h-3.5 ml-0.5 bg-sky-500 animate-pulse rounded-sm align-middle" />
                              )}
                            </div>
                            {msg.role === "user" && (
                              <div className="w-7 h-7 rounded-full bg-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                                <User className="w-4 h-4 text-slate-500" />
                              </div>
                            )}
                          </motion.div>
                        ))}
                        <div ref={chatBottomRef} />
                      </div>
                    )}

                    {/* 채팅 입력창 */}
                    <div className="flex gap-2 items-end">
                      <textarea
                        ref={chatInputRef}
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) handleChatSend();
                        }}
                        placeholder="추가로 궁금한 점을 입력하세요... (Ctrl+Enter로 전송)"
                        rows={2}
                        disabled={isChatting}
                        className="flex-1 px-4 py-3 rounded-xl border border-sky-200 bg-white text-sm placeholder:text-slate-400 outline-none focus:ring-4 focus:ring-sky-100 focus:border-sky-400 resize-none transition-all disabled:opacity-50"
                      />
                      <Button
                        onClick={handleChatSend}
                        disabled={!chatInput.trim() || isChatting}
                        className="shrink-0 bg-sky-600 hover:bg-sky-700 h-auto px-3.5 py-3 rounded-xl"
                      >
                        <SendHorizontal className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>

              {/* ② 공식 문서 참조 */}
              {refs && (
                <>
                  {refs.docRefs.length > 0 && (
                    <CardContent className="pt-5 pb-5">
                      <div className="flex items-center gap-2 mb-3">
                        <div className="w-6 h-6 rounded-full bg-indigo-100 flex items-center justify-center shrink-0">
                          <span className="text-xs font-bold text-indigo-700">2</span>
                        </div>
                        <h4 className="font-semibold text-sm text-slate-800">공식 문서 참조</h4>
                        <span className="text-xs bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded-full font-medium">{refs.docRefs.length}건</span>
                      </div>
                      <div className="space-y-4">
                        {refs.docRefs.map((doc, i) => (
                          <motion.div
                            key={i}
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: i * 0.08 }}
                            className="rounded-xl border border-indigo-100 bg-white hover:border-indigo-300 hover:shadow-sm transition-all overflow-hidden"
                          >
                            {/* 문서 헤더 */}
                            <div className="flex items-start justify-between gap-3 px-4 pt-4 pb-3 border-b border-indigo-50">
                              <div className="flex items-start gap-2 min-w-0">
                                <BookOpen className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
                                <div className="min-w-0">
                                  <span className="font-semibold text-sm text-indigo-900 block">{doc.title}</span>
                                  <p className="text-xs text-slate-400 font-mono truncate mt-0.5">{doc.url}</p>
                                </div>
                              </div>
                              <a
                                href={doc.url}
                                target="_blank"
                                rel="noreferrer"
                                className="shrink-0 flex items-center gap-1 text-xs text-indigo-600 hover:text-indigo-800 font-medium border border-indigo-200 rounded-lg px-2.5 py-1 hover:bg-indigo-50 transition-colors"
                              >
                                <Link2 className="w-3 h-3" />문서 열기
                              </a>
                            </div>

                            {/* 참조 문단 */}
                            {doc.keyExcerpt && (
                              <div className="px-4 py-3 bg-indigo-50/40">
                                <div className="flex items-center gap-1.5 mb-2">
                                  <Quote className="w-3.5 h-3.5 text-indigo-400" />
                                  <span className="text-xs font-semibold text-indigo-600">참조 문단</span>
                                </div>
                                <blockquote className="text-sm text-slate-700 leading-relaxed pl-3 border-l-[3px] border-indigo-300 italic">
                                  {doc.keyExcerpt}
                                </blockquote>
                              </div>
                            )}
                          </motion.div>
                        ))}
                      </div>
                    </CardContent>
                  )}

                  {/* ③ Slack 참조 */}
                  {refs.slackRefs.length > 0 && (
                    <CardContent className="pt-5 pb-5">
                      <div className="flex items-center gap-2 mb-3">
                        <div className="w-6 h-6 rounded-full bg-emerald-100 flex items-center justify-center shrink-0">
                          <span className="text-xs font-bold text-emerald-700">{refs.docRefs.length > 0 ? "3" : "2"}</span>
                        </div>
                        <h4 className="font-semibold text-sm text-slate-800">Slack 관련 대화</h4>
                        <span className="text-xs bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full font-medium">{refs.slackRefs.length}건</span>
                      </div>
                      <div className="space-y-3">
                        {refs.slackRefs.map((msg, i) => (
                          <motion.div
                            key={i}
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: i * 0.08 }}
                            className="rounded-xl border border-emerald-100 bg-white hover:border-emerald-300 hover:shadow-sm transition-all"
                          >
                            <div className="flex items-start justify-between gap-3 px-4 pt-3 pb-1">
                              <div className="flex items-center gap-2">
                                <MessageSquare className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                                <span className="text-xs font-bold text-emerald-800">#{msg.channelName}</span>
                                <span className="text-xs text-slate-400">{msg.user}</span>
                              </div>
                              {msg.permalink && (
                                <a
                                  href={msg.permalink}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="shrink-0 flex items-center gap-1 text-xs text-emerald-600 hover:text-emerald-800 font-medium border border-emerald-200 rounded-lg px-2.5 py-1 hover:bg-emerald-50 transition-colors"
                                >
                                  <ExternalLink className="w-3 h-3" />Slack 열기
                                </a>
                              )}
                            </div>
                            <div className="px-4 pb-3 pt-2 text-sm text-slate-700 line-clamp-4 leading-relaxed">
                              {msg.text}
                            </div>
                          </motion.div>
                        ))}
                      </div>
                    </CardContent>
                  )}

                  {/* 에스컬레이션 */}
                  {!refs.hasRefs && refs.escalation && (
                    <CardContent className="pt-5 pb-5">
                      <div
                        className="rounded-xl border border-amber-200 bg-amber-50 overflow-hidden cursor-pointer"
                        onClick={() => setEscalationExpanded((v) => !v)}
                      >
                        <div className="flex items-center justify-between px-4 py-3">
                          <div className="flex items-center gap-2">
                            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                            <h4 className="font-semibold text-sm text-amber-900">참조 자료 없음 — 본사 에스컬레이션 가이드</h4>
                          </div>
                          {escalationExpanded ? <ChevronUp className="w-4 h-4 text-amber-600" /> : <ChevronDown className="w-4 h-4 text-amber-600" />}
                        </div>
                        <AnimatePresence initial={false}>
                          {escalationExpanded && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.22 }}
                            >
                              <div className="px-4 pb-4 border-t border-amber-200">
                                <p className="text-sm text-amber-800 leading-relaxed whitespace-pre-wrap mt-3">{refs.escalation}</p>
                                <div className="mt-3 flex gap-2">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="border-amber-300 text-amber-800 hover:bg-amber-100"
                                    onClick={(e) => { e.stopPropagation(); handleCopy(refs.escalation!); }}
                                  >
                                    <Copy className="w-3.5 h-3.5 mr-1.5" />복사
                                  </Button>
                                </div>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </CardContent>
                  )}
                </>
              )}

              {isAnalyzing && !refs && (
                <CardContent className="pt-4 pb-5">
                  <div className="flex items-center gap-3 text-sm text-sky-700 animate-pulse">
                    <Search className="w-4 h-4" />
                    공식 문서 및 Slack 히스토리 탐색 중...
                  </div>
                </CardContent>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </Card>

      {/* ══════════════════════════════════════════════════════════
          AI 답변 초안 (SECONDARY)
      ══════════════════════════════════════════════════════════ */}
      <Card className="relative overflow-hidden border-primary/20 shadow-md shadow-primary/5">
        <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-primary to-indigo-500" />
        <CardHeader className="bg-slate-50/50">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="text-lg font-semibold flex items-center gap-2">
              <Bot className="w-5 h-5 text-primary" />
              AI 답변 초안
            </h3>
            <div className="flex items-center gap-2">
              {displayAnswer && !isStreaming && !isEditing && (
                <>
                  <Button size="sm" variant="ghost" onClick={() => handleCopy(displayAnswer)} className="text-slate-500 h-9 px-3">
                    <Copy className="w-4 h-4 mr-1.5" />복사
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => { setEditedAnswer(displayAnswer); setIsEditing(true); setRefinedAnswer(""); }} className="h-9 px-3">
                    <Pencil className="w-4 h-4 mr-1.5" />직접 수정
                  </Button>
                  <Button size="sm" variant="outline" onClick={handleGenerate} className="text-slate-500 h-9 px-3">
                    <RotateCcw className="w-4 h-4 mr-1.5" />재생성
                  </Button>
                </>
              )}
              {!displayAnswer && !isStreaming && (
                <Button size="sm" onClick={handleGenerate} isLoading={isGenerating}>
                  <Sparkles className="w-4 h-4 mr-2" />
                  {isGenerating ? "생성 중..." : "답변 생성하기"}
                </Button>
              )}
              {isEditing && (
                <Button size="sm" variant="ghost" onClick={() => setIsEditing(false)} className="text-slate-500">
                  <X className="w-4 h-4 mr-1" />취소
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <motion.div layout className="min-h-[100px]">
            <AnimatePresence mode="wait">
              {isEditing ? (
                <motion.div key="edit" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-3">
                  <textarea
                    value={editedAnswer}
                    onChange={(e) => setEditedAnswer(e.target.value)}
                    className="w-full min-h-[200px] px-4 py-3 rounded-xl border border-primary/40 bg-white text-sm text-slate-800 leading-relaxed outline-none focus:ring-4 focus:ring-primary/10 resize-y font-inherit"
                    placeholder="답변을 직접 수정하세요..."
                  />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setIsEditing(false)} className="text-slate-500">취소</Button>
                    <Button size="sm" onClick={handleSave} isLoading={isSaving}>
                      <Save className="w-4 h-4 mr-1.5" />저장
                    </Button>
                  </div>
                </motion.div>
              ) : isStreaming || displayAnswer ? (
                <motion.div key="answer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="prose prose-sm max-w-none text-slate-800 bg-white p-5 rounded-xl border border-primary/10 leading-relaxed whitespace-pre-wrap shadow-inner shadow-slate-100 text-sm">
                  {displayAnswer}
                  {isStreaming && <span className="inline-block w-2 h-4 ml-1 bg-primary animate-pulse rounded-sm" />}
                </motion.div>
              ) : (
                <motion.div key="empty" className="h-full flex flex-col items-center justify-center py-8 text-center">
                  <div className="w-12 h-12 bg-primary/10 rounded-full flex items-center justify-center mb-3">
                    <Sparkles className="w-6 h-6 text-primary" />
                  </div>
                  <p className="text-muted-foreground text-sm max-w-xs">
                    문제 분석 후 "답변 생성하기"를 클릭하면 공식 문서와 Slack 히스토리를 참조한 답변 초안이 작성됩니다.
                  </p>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </CardContent>
      </Card>

      {/* 프롬프트로 수정 */}
      {displayAnswer && !isEditing && (
        <Card className="border-violet-200/60 bg-gradient-to-br from-violet-50/40 to-white">
          <CardHeader className="bg-transparent">
            <h3 className="text-base font-semibold flex items-center gap-2 text-violet-800">
              <Wand2 className="w-4 h-4 text-violet-500" />
              프롬프트로 수정
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">AI에게 수정 지시를 입력하면 답변을 자동으로 다듬어줍니다.</p>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {["더 친절한 톤으로", "더 간결하게", "더 상세하게", "공식적인 문체로", "비공식적인 문체로"].map((preset) => (
                  <button
                    key={preset}
                    onClick={() => setRefineInstruction(preset)}
                    className="text-xs px-3 py-1.5 rounded-full border border-violet-200 bg-white text-violet-700 hover:bg-violet-50 hover:border-violet-300 transition-colors"
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <textarea
                  value={refineInstruction}
                  onChange={(e) => setRefineInstruction(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) handleRefine(); }}
                  placeholder="예: 더 친절한 톤으로 바꿔줘, 사과 문구 추가해줘..."
                  rows={2}
                  className="flex-1 px-4 py-3 rounded-xl border border-violet-200 bg-white text-sm placeholder:text-slate-400 outline-none focus:ring-4 focus:ring-violet-100 focus:border-violet-400 resize-none transition-all"
                />
                <Button
                  onClick={handleRefine}
                  isLoading={isRefining}
                  disabled={!refineInstruction.trim() || isRefining}
                  className="shrink-0 bg-violet-600 hover:bg-violet-700 h-auto px-4 rounded-xl"
                >
                  <Wand2 className="w-4 h-4" />
                </Button>
              </div>
              <p className="text-[11px] text-slate-400">Ctrl+Enter 또는 Cmd+Enter로 바로 실행</p>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
