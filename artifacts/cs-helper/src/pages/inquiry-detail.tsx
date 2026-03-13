import { useState, useMemo } from "react";
import { useParams, Link } from "wouter";
import { useGetInquiry, useUpdateInquiry, getGetInquiryQueryKey, InquiryStatus, SlackMessage } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Card, CardHeader, CardContent, Badge, Select, Skeleton } from "@/components/ui";
import { formatDate, toast } from "@/lib/utils";
import { ArrowLeft, User, Mail, Calendar, Sparkles, MessageSquare, ExternalLink, Bot, CheckCircle } from "lucide-react";
import { motion } from "framer-motion";

export default function InquiryDetail() {
  const { id } = useParams<{ id: string }>();
  const numericId = Number(id);
  const queryClient = useQueryClient();
  
  const { data: inquiry, isLoading, error } = useGetInquiry(numericId);
  const updateMutation = useUpdateInquiry();

  const [isGenerating, setIsGenerating] = useState(false);
  const [streamedAnswer, setStreamedAnswer] = useState("");
  const [streamedSlackRefs, setStreamedSlackRefs] = useState<SlackMessage[]>([]);

  const parsedSlackRefs = useMemo<SlackMessage[]>(() => {
    if (streamedSlackRefs.length > 0) return streamedSlackRefs;
    if (!inquiry?.slackReferences) return [];
    try { return JSON.parse(inquiry.slackReferences) as SlackMessage[]; }
    catch { return []; }
  }, [inquiry?.slackReferences, streamedSlackRefs]);

  const handleGenerate = async () => {
    if (isGenerating) return;
    setIsGenerating(true);
    setStreamedAnswer("");
    setStreamedSlackRefs([]);
    
    try {
      const res = await fetch(`/api/cs/inquiries/${numericId}/generate-answer`, { method: "POST" });
      if (!res.body) throw new Error("No response body");

      const reader = res.body.getReader();
      const decoder = new TextDecoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        const lines = chunk.split("\n");

        for (const line of lines) {
          if (line.startsWith("data: ")) {
            const dataStr = line.slice(6).trim();
            if (!dataStr) continue;
            try {
              const data = JSON.parse(dataStr);
              if (data.content) {
                setStreamedAnswer((prev) => prev + data.content);
              }
              if (data.done) {
                 if (data.slackMessages) {
                    setStreamedSlackRefs(data.slackMessages);
                 }
                 toast.success("AI 답변이 성공적으로 생성되었습니다.");
                 queryClient.invalidateQueries({ queryKey: getGetInquiryQueryKey(numericId) });
              }
            } catch (e) {
              console.error("SSE parse error:", e);
            }
          }
        }
      }
    } catch (err) {
      toast.error("답변 생성 중 오류가 발생했습니다.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleStatusChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newStatus = e.target.value as InquiryStatus;
    updateMutation.mutate({ id: numericId, data: { status: newStatus } }, {
      onSuccess: () => {
        toast.success("상태가 변경되었습니다.");
        queryClient.invalidateQueries({ queryKey: getGetInquiryQueryKey(numericId) });
      }
    });
  };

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
            <div className="flex items-center gap-3 text-sm text-slate-500 mt-1">
              <span className="flex items-center"><User className="w-4 h-4 mr-1"/> {inquiry.customerName}</span>
              {inquiry.customerEmail && <span className="flex items-center"><Mail className="w-4 h-4 mr-1"/> {inquiry.customerEmail}</span>}
              <span className="flex items-center"><Calendar className="w-4 h-4 mr-1"/> {formatDate(inquiry.createdAt)}</span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <Badge status={inquiry.status} className="text-sm px-3 py-1.5" />
          <Select 
            value={inquiry.status} 
            onChange={handleStatusChange} 
            className="w-40 bg-white"
            disabled={updateMutation.isPending}
          >
            <option value="pending">접수 대기</option>
            <option value="in_progress">처리 중</option>
            <option value="resolved">완료</option>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column */}
        <div className="lg:col-span-2 space-y-6">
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

          <Card className="relative overflow-hidden border-primary/20 shadow-lg shadow-primary/5">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-primary to-indigo-500" />
            <CardHeader className="bg-slate-50/50">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-semibold flex items-center">
                  <Bot className="w-5 h-5 mr-2 text-primary" />
                  AI 답변 초안
                </h3>
                {(!inquiry.aiAnswer || isGenerating) && (
                  <Button size="sm" onClick={handleGenerate} isLoading={isGenerating}>
                    <Sparkles className="w-4 h-4 mr-2" />
                    {isGenerating ? "생성 중..." : "답변 생성하기"}
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent>
              <motion.div layout className="min-h-[120px]">
                {isGenerating || streamedAnswer ? (
                  <div className="prose prose-sm max-w-none text-slate-800 bg-white p-5 rounded-xl border border-primary/10 leading-relaxed whitespace-pre-wrap shadow-inner shadow-slate-100">
                    {streamedAnswer}
                    {isGenerating && <span className="inline-block w-2 h-4 ml-1 bg-primary animate-pulse" />}
                  </div>
                ) : inquiry.aiAnswer ? (
                  <div className="space-y-4">
                    <div className="prose prose-sm max-w-none text-slate-800 bg-white p-5 rounded-xl border border-border leading-relaxed whitespace-pre-wrap">
                      {inquiry.aiAnswer}
                    </div>
                    <div className="flex justify-end">
                      <Button size="sm" variant="outline" onClick={handleGenerate} className="text-slate-500">
                        다시 생성하기
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="h-full flex flex-col items-center justify-center py-8 text-center">
                    <div className="w-12 h-12 bg-primary/10 rounded-full flex items-center justify-center mb-3">
                      <Sparkles className="w-6 h-6 text-primary" />
                    </div>
                    <p className="text-muted-foreground text-sm max-w-xs">
                      우측 상단의 버튼을 클릭하여 공식 문서와 Slack 히스토리를 기반으로 한 답변 초안을 생성하세요.
                    </p>
                  </div>
                )}
              </motion.div>
            </CardContent>
          </Card>
        </div>

        {/* Right Column */}
        <div className="space-y-6">
          <Card>
            <CardHeader className="py-4">
              <h3 className="font-semibold flex items-center text-sm">
                <CheckCircle className="w-4 h-4 mr-2 text-emerald-600" />
                Slack 참조 문서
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
                      <p className="text-xs text-slate-600 line-clamp-3">{msg.text}</p>
                      {msg.channelName && (
                        <div className="mt-2 text-[10px] text-slate-400 font-medium">
                          #{msg.channelName}
                        </div>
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
