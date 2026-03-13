import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useListSlackChannels, useSearchSlack, SlackMessage } from "@workspace/api-client-react";
import { Button, Card, Input, Select, Badge, Skeleton } from "@/components/ui";
import { Search, Hash, ExternalLink, MessageSquare } from "lucide-react";
import { toast } from "@/lib/utils";

const searchSchema = z.object({
  query: z.string().min(2, "검색어를 2자 이상 입력해주세요"),
  channelId: z.string().optional(),
});
type SearchForm = z.infer<typeof searchSchema>;

export default function SlackSearchPage() {
  const { data: channels, isLoading: channelsLoading } = useListSlackChannels();
  const searchMutation = useSearchSlack();
  const [results, setResults] = useState<SlackMessage[] | null>(null);

  const { register, handleSubmit, formState: { errors } } = useForm<SearchForm>({
    resolver: zodResolver(searchSchema),
  });

  const onSubmit = (formData: SearchForm) => {
    searchMutation.mutate({ 
      data: { query: formData.query, channelId: formData.channelId || undefined, limit: 20 } 
    }, {
      onSuccess: (res) => {
        setResults(res.messages);
        if (res.messages.length === 0) {
          toast.info("검색 결과가 없습니다.");
        }
      },
      onError: () => toast.error("검색 중 오류가 발생했습니다.")
    });
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-in fade-in duration-300">
      <div>
        <h1 className="text-2xl font-bold font-display mb-2">Slack 메시지 통합 검색</h1>
        <p className="text-muted-foreground">내부 슬랙 채널의 과거 고객 대응 히스토리를 직접 검색하여 참고하세요.</p>
      </div>

      <Card className="p-6">
        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col sm:flex-row gap-4 items-start sm:items-end">
          <div className="flex-1 w-full">
            <Input 
              label="검색 키워드" 
              placeholder="예: 결제 실패, 회원가입 오류..." 
              {...register("query")} 
              error={errors.query?.message}
            />
          </div>
          <div className="w-full sm:w-64">
            {channelsLoading ? (
              <Skeleton className="h-[72px] w-full" />
            ) : (
              <Select label="검색 채널 (선택)" {...register("channelId")}>
                <option value="">모든 접근 가능 채널</option>
                {channels?.map(ch => (
                  <option key={ch.id} value={ch.id}>#{ch.name}</option>
                ))}
              </Select>
            )}
          </div>
          <Button type="submit" size="md" className="w-full sm:w-auto h-[46px]" isLoading={searchMutation.isPending}>
            <Search className="w-4 h-4 mr-2" /> 검색
          </Button>
        </form>
      </Card>

      <div className="space-y-4 pt-4">
        {searchMutation.isPending ? (
          Array(3).fill(0).map((_, i) => <Skeleton key={i} className="h-32 w-full rounded-2xl" />)
        ) : results ? (
          results.length > 0 ? (
            results.map((msg, idx) => (
              <Card key={idx} className="p-5 hover:border-primary/30 transition-colors">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center font-bold text-slate-600 text-sm">
                      {msg.user.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <p className="font-semibold text-sm text-slate-900">{msg.user}</p>
                      <div className="flex items-center text-xs text-muted-foreground mt-0.5">
                        <Hash className="w-3 h-3 mr-0.5" />
                        {msg.channelName || msg.channelId}
                      </div>
                    </div>
                  </div>
                  {msg.permalink && (
                    <a href={msg.permalink} target="_blank" rel="noreferrer">
                      <Button variant="outline" size="sm" className="h-8 text-xs">
                        Slack에서 보기 <ExternalLink className="w-3 h-3 ml-1.5" />
                      </Button>
                    </a>
                  )}
                </div>
                <div className="bg-slate-50 p-4 rounded-xl text-sm text-slate-700 whitespace-pre-wrap border border-slate-100">
                  {msg.text}
                </div>
              </Card>
            ))
          ) : null
        ) : (
          <div className="py-16 text-center text-slate-400">
            <MessageSquare className="w-12 h-12 mx-auto mb-4 opacity-20" />
            <p>궁금한 내용을 검색해보세요.</p>
          </div>
        )}
      </div>
    </div>
  );
}
