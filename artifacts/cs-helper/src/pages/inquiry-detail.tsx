import { useState, useMemo, useRef, useEffect } from "react";
import { useParams, Link } from "wouter";
import { useGetInquiry, useUpdateInquiry, getGetInquiryQueryKey, InquiryStatus, SlackMessage } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Card, CardHeader, CardContent, Badge, Select, Skeleton, Textarea } from "@/components/ui";
import { formatDate, toast } from "@/lib/utils";
import { ArrowLeft, User, Mail, Calendar, Sparkles, MessageSquare, ExternalLink, Bot, CheckCircle, Pencil, Save, X, Wand2, RotateCcw, Copy } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

export default function InquiryDetail() {
  const { id } = useParams<{ id: string }>();
  const numericId = Number(id);
  const queryClient = useQueryClient();

  const { data: inquiry, isLoading, error } = useGetInquiry(numericId);
  const updateMutation = useUpdateInquiry();

  // --- AI 생성 상태 ---
  const [isGenerating, setIsGenerating] = useState(false);
  const [streamedAnswer, setStreamedAnswer] = useState("");
  const [streamedSlackRefs, setStreamedSlackRefs] = useState<SlackMessage[]>([]);

  // --- 직접 수정 상태 ---
  const [isEditing, setIsEditing] = useState(false);
  const [editedAnswer, setEditedAnswer] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  // --- 프롬프트 기반 수정 상태 ---
  const [refineInstruction, setRefineInstruction] = useState("");
  const [isRefining, setIsRefining] = useState(false);
  const [refinedAnswer, setRefinedAnswer] = useState("");

  // 현재 보여줄 답변 (스트리밍 > 정제 중 > DB 저장값 순)
  const currentAnswer = streamedAnswer || inquiry?.aiAnswer || "";

  const parsedSlackRefs = useMemo<SlackMessage[]>(() => {
    if (streamedSlackRefs.length > 0) return streamedSlackRefs;
    if (!inquiry?.slackReferences) return [];
    try { return JSON.parse(inquiry.slackReferences) as SlackMessage[]; }
    catch { return []; }
  }, [inquiry?.slackReferences, streamedSlackRefs]);

  // 직접 수정 시작: 현재 답변을 textarea에 세팅
  const startEditing = () => {
    setEditedAnswer(currentAnswer);
    setIsEditing(true);
    setRefinedAnswer("");
  };

  // 직접 수정 취소
  const cancelEditing = () => {
    setIsEditing(false);
    setEditedAnswer("");
  };

  // 직접 수정 저장
  const handleSave = async () => {
    if (!editedAnswer.trim()) return;
    setIsSaving(true);
    try {
      const res = await fetch(`/api/cs/inquiries/${numericId}/save-answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aiAnswer: editedAnswer }),
      });
      if (!res.ok) throw new Error("저장 실패");
      toast.success("답변이 저장되었습니다.");
      setIsEditing(false);
      setStreamedAnswer(editedAnswer);
      queryClient.invalidateQueries({ queryKey: getGetInquiryQueryKey(numericId) });
    } catch {
      toast.error("저장 중 오류가 발생했습니다.");
    } finally {
      setIsSaving(false);
    }
  };

  // AI 답변 생성
  const handleGenerate = async () => {
    if (isGenerating) return;
    setIsGenerating(true);
    setStreamedAnswer("");
    setStreamedSlackRefs([]);
    setRefinedAnswer("");
    setIsEditing(false);

    try {
      const res = await fetch(`/api/cs/inquiries/${numericId}/generate-answer`, { method: "POST" });
      if (!res.body) throw new Error("No response body");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const lines = decoder.decode(value, { stream: true }).split("\n");
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const dataStr = line.slice(6).trim();
          if (!dataStr) continue;
          try {
            const data = JSON.parse(dataStr);
            if (data.content) setStreamedAnswer((prev) => prev + data.content);
            if (data.done) {
              if (data.slackMessages) setStreamedSlackRefs(data.slackMessages);
              toast.success("AI 답변이 생성되었습니다.");
              queryClient.invalidateQueries({ queryKey: getGetInquiryQueryKey(numericId) });
            }
            if (data.error) toast.error(data.error);
          } catch {}
        }
      }
    } catch {
      toast.error("답변 생성 중 오류가 발생했습니다.");
    } finally {
      setIsGenerating(false);
    }
  };

  // 프롬프트로 AI 수정
  const handleRefine = async () => {
    if (isRefining || !refineInstruction.trim()) return;
    const answerToRefine = currentAnswer;
    if (!answerToRefine) {
      toast.error("먼저 답변을 생성해주세요.");
      return;
    }

    setIsRefining(true);
    setRefinedAnswer("");
    setIsEditing(false);

    try {
      const res = await fetch(`/api/cs/inquiries/${numericId}/refine-answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instruction: refineInstruction, currentAnswer: answerToRefine }),
      });
      if (!res.body) throw new Error("No response body");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const lines = decoder.decode(value, { stream: true }).split("\n");
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const dataStr = line.slice(6).trim();
          if (!dataStr) continue;
          try {
            const data = JSON.parse(dataStr);
            if (data.content) setRefinedAnswer((prev) => prev + data.content);
            if (data.done) {
              toast.success("답변이 수정되었습니다.");
              setRefineInstruction("");
              queryClient.invalidateQueries({ queryKey: getGetInquiryQueryKey(numericId) });
            }
            if (data.error) toast.error(data.error);
          } catch {}
        }
      }
    } catch {
      toast.error("답변 수정 중 오류가 발생했습니다.");
    } finally {
      setIsRefining(false);
    }
  };

  const handleStatusChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newStatus = e.target.value as InquiryStatus;
    updateMutation.mutate({ id: numericId, data: { status: newStatus } }, {
      onSuccess: () => {
        toast.success("상태가 변경되었습니다.");
        queryClient.invalidateQueries({ queryKey: getGetInquiryQueryKey(numericId) });
      },
    });
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text).then(() => toast.success("클립보드에 복사되었습니다."));
  };

  // 표시할 최종 답변 (정제 중이거나 완료된 refinedAnswer 우선)
  const displayAnswer = refinedAnswer || streamedAnswer || inquiry?.aiAnswer || "";
  const isStreaming = isGenerating || isRefining;

  if (isLoading) return <div className="p-8"><Skeleton className="h-64 w-full" /></div>;
  if (error || !inquiry) return <div className="p-8 text-center text-red-500">문의를 찾을 수 없습니다.</div>;

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Link href="/">
            <Button variant="ghost" size="icon" className="shrink-0 text-slate-500"><ArrowLeft className="w-5 h-5" /></Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold font-display">{inquiry.title}</h1>
            <div className="flex items-center gap-3 text-sm text-slate-500 mt-1 flex-wrap">
              <span className="flex items-center"><User className="w-4 h-4 mr-1" />{inquiry.customerName}</span>
              {inquiry.customerEmail && <span className="flex items-center"><Mail className="w-4 h-4 mr-1" />{inquiry.customerEmail}</span>}
              <span className="flex items-center"><Calendar className="w-4 h-4 mr-1" />{formatDate(inquiry.createdAt)}</span>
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

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column */}
        <div className="lg:col-span-2 space-y-6">
          {/* 문의 내용 */}
          <Card className="bg-white">
            <CardHeader>
              <h3 className="text-lg font-semibold flex items-center">
                <MessageSquare className="w-5 h-5 mr-2 text-primary" />
                문의 내용
              </h3>
            </CardHeader>
            <CardContent>
              <div className="whitespace-pre-wrap text-slate-700 leading-relaxed bg-slate-50 p-5 rounded-xl border border-border/50">
                {inquiry.content}
              </div>
            </CardContent>
          </Card>

          {/* AI 답변 초안 */}
          <Card className="relative overflow-hidden border-primary/20 shadow-lg shadow-primary/5">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-primary to-indigo-500" />
            <CardHeader className="bg-slate-50/50">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h3 className="text-lg font-semibold flex items-center">
                  <Bot className="w-5 h-5 mr-2 text-primary" />
                  AI 답변 초안
                </h3>
                <div className="flex items-center gap-2">
                  {displayAnswer && !isStreaming && !isEditing && (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => handleCopy(displayAnswer)} className="text-slate-500 h-9 px-3">
                        <Copy className="w-4 h-4 mr-1.5" />복사
                      </Button>
                      <Button size="sm" variant="outline" onClick={startEditing} className="h-9 px-3">
                        <Pencil className="w-4 h-4 mr-1.5" />직접 수정
                      </Button>
                      <Button size="sm" variant="outline" onClick={handleGenerate} isLoading={isGenerating} className="text-slate-500 h-9 px-3">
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
                    <Button size="sm" variant="ghost" onClick={cancelEditing} className="text-slate-500">
                      <X className="w-4 h-4 mr-1" />취소
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <motion.div layout className="min-h-[120px]">
                <AnimatePresence mode="wait">
                  {isEditing ? (
                    <motion.div key="edit" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-3">
                      <textarea
                        value={editedAnswer}
                        onChange={(e) => setEditedAnswer(e.target.value)}
                        className="w-full min-h-[240px] px-4 py-3 rounded-xl border border-primary/40 bg-white text-sm text-slate-800 leading-relaxed outline-none focus:ring-4 focus:ring-primary/10 resize-y font-inherit"
                        placeholder="답변을 직접 수정하세요..."
                      />
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="ghost" onClick={cancelEditing} className="text-slate-500">취소</Button>
                        <Button size="sm" onClick={handleSave} isLoading={isSaving}>
                          <Save className="w-4 h-4 mr-1.5" />저장
                        </Button>
                      </div>
                    </motion.div>
                  ) : isStreaming || displayAnswer ? (
                    <motion.div key="answer" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="prose prose-sm max-w-none text-slate-800 bg-white p-5 rounded-xl border border-primary/10 leading-relaxed whitespace-pre-wrap shadow-inner shadow-slate-100">
                      {displayAnswer}
                      {isStreaming && <span className="inline-block w-2 h-4 ml-1 bg-primary animate-pulse rounded-sm" />}
                    </motion.div>
                  ) : (
                    <motion.div key="empty" className="h-full flex flex-col items-center justify-center py-8 text-center">
                      <div className="w-12 h-12 bg-primary/10 rounded-full flex items-center justify-center mb-3">
                        <Sparkles className="w-6 h-6 text-primary" />
                      </div>
                      <p className="text-muted-foreground text-sm max-w-xs">
                        "답변 생성하기" 버튼을 클릭하여 공식 문서와 Slack 히스토리를 기반으로 한 답변 초안을 생성하세요.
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
                <h3 className="text-base font-semibold flex items-center text-violet-800">
                  <Wand2 className="w-4 h-4 mr-2 text-violet-500" />
                  프롬프트로 수정
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">AI에게 수정 지시를 입력하면 답변을 자동으로 다듬어줍니다.</p>
              </CardHeader>
              <CardContent className="pt-0">
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2 mb-1">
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
                      placeholder="예: 더 친절한 톤으로 바꿔줘, 마지막에 사과 문구 추가해줘, 두 번째 단락을 삭제해줘..."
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

        {/* Right Column - Slack 참조 */}
        <div className="space-y-6">
          <Card>
            <CardHeader className="py-4">
              <h3 className="font-semibold flex items-center text-sm">
                <CheckCircle className="w-4 h-4 mr-2 text-emerald-600" />
                Slack 참조 메시지
              </h3>
            </CardHeader>
            <CardContent className="px-4 pb-4 pt-0">
              {parsedSlackRefs.length > 0 ? (
                <div className="space-y-3">
                  {parsedSlackRefs.map((msg, i) => (
                    <div key={i} className="bg-slate-50 rounded-xl p-3 border border-border/60 hover:border-primary/30 transition-colors">
                      <div className="flex justify-between items-start mb-1">
                        <span className="text-xs font-bold text-slate-900">{msg.user}</span>
                        {msg.permalink && (
                          <a href={msg.permalink} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 line-clamp-4">{msg.text}</p>
                      {msg.channelName && (
                        <div className="mt-2 text-[10px] text-slate-400 font-medium">#{msg.channelName}</div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center py-6">
                  <p className="text-sm text-muted-foreground">참조된 Slack 메시지가 없습니다.</p>
                  <p className="text-xs text-slate-400 mt-1">답변 생성 시 자동으로 탐색됩니다.</p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
