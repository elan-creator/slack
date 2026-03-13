import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useListInquiries, useCreateInquiry } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { getListInquiriesQueryKey } from "@workspace/api-client-react";
import { Button, Card, Input, Textarea, Badge, Modal, Skeleton } from "@/components/ui";
import { formatShortDate, toast } from "@/lib/utils";
import { MessageSquarePlus, Inbox, Clock, Activity, CheckCircle2, ArrowRight } from "lucide-react";

const createSchema = z.object({
  customerName: z.string().min(1, "고객명을 입력해주세요"),
  customerEmail: z.string().email("유효한 이메일을 입력해주세요").optional().or(z.literal("")),
  title: z.string().min(1, "제목을 입력해주세요"),
  content: z.string().min(1, "문의 내용을 입력해주세요"),
});
type CreateForm = z.infer<typeof createSchema>;

export default function Dashboard() {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const [isModalOpen, setIsModalOpen] = useState(false);
  
  const { data, isLoading } = useListInquiries({ limit: 100 });
  const createMutation = useCreateInquiry();

  const { register, handleSubmit, reset, formState: { errors } } = useForm<CreateForm>({
    resolver: zodResolver(createSchema),
  });

  const onSubmit = (formData: CreateForm) => {
    createMutation.mutate({ data: formData }, {
      onSuccess: (res) => {
        toast.success("새 문의가 등록되었습니다.");
        queryClient.invalidateQueries({ queryKey: getListInquiriesQueryKey() });
        setIsModalOpen(false);
        reset();
        navigate(`/inquiries/${res.id}`);
      },
      onError: () => toast.error("등록에 실패했습니다.")
    });
  };

  const pendingCount = data?.inquiries.filter(i => i.status === "pending").length || 0;
  const inProgressCount = data?.inquiries.filter(i => i.status === "in_progress").length || 0;
  const resolvedCount = data?.inquiries.filter(i => i.status === "resolved").length || 0;

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* Header Banner */}
      <div className="relative rounded-3xl overflow-hidden bg-slate-900 text-white shadow-xl shadow-primary/10">
        <img 
          src={`${import.meta.env.BASE_URL}images/dashboard-banner.png`} 
          alt="Dashboard banner" 
          className="absolute inset-0 w-full h-full object-cover opacity-40 mix-blend-overlay"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-slate-900/90 to-transparent" />
        <div className="relative z-10 p-8 md:p-12 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div>
            <h2 className="text-3xl md:text-4xl font-bold font-display text-white mb-2">오늘도 활기찬 하루 되세요!</h2>
            <p className="text-slate-300 max-w-md text-sm md:text-base leading-relaxed">
              고객의 질문에 AI와 Slack 히스토리를 활용해 빠르고 정확하게 답변을 제공하세요.
            </p>
          </div>
          <Button size="lg" onClick={() => setIsModalOpen(true)} className="shrink-0 bg-white text-slate-900 hover:bg-slate-100 shadow-xl">
            <MessageSquarePlus className="w-5 h-5 mr-2" />
            새 문의 등록
          </Button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {[
          { label: "접수 대기", value: pendingCount, icon: Clock, color: "text-amber-600", bg: "bg-amber-100" },
          { label: "처리 중", value: inProgressCount, icon: Activity, color: "text-blue-600", bg: "bg-blue-100" },
          { label: "답변 완료", value: resolvedCount, icon: CheckCircle2, color: "text-emerald-600", bg: "bg-emerald-100" },
        ].map((stat, i) => (
          <Card key={i} className="p-6 flex items-center gap-4 hover:shadow-md transition-shadow">
            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${stat.bg}`}>
              <stat.icon className={`w-6 h-6 ${stat.color}`} />
            </div>
            <div>
              <p className="text-sm font-medium text-muted-foreground">{stat.label}</p>
              <p className="text-2xl font-bold font-display">{isLoading ? "-" : stat.value}</p>
            </div>
          </Card>
        ))}
      </div>

      {/* Recent Inquiries */}
      <div>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold font-display">최근 접수된 문의</h3>
          <Link href="/history" className="text-sm font-medium text-primary hover:underline flex items-center">
            전체 보기 <ArrowRight className="w-4 h-4 ml-1" />
          </Link>
        </div>

        <div className="space-y-3">
          {isLoading ? (
            Array(3).fill(0).map((_, i) => <Skeleton key={i} className="h-24 w-full rounded-2xl" />)
          ) : data?.inquiries && data.inquiries.length > 0 ? (
            data.inquiries.slice(0, 5).map((inquiry) => (
              <Link key={inquiry.id} href={`/inquiries/${inquiry.id}`} className="block group">
                <Card className="p-5 flex flex-col sm:flex-row sm:items-center gap-4 group-hover:border-primary/40 group-hover:shadow-md transition-all">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-3 mb-1">
                      <h4 className="font-semibold text-slate-900 truncate">{inquiry.title}</h4>
                      <Badge status={inquiry.status} />
                    </div>
                    <p className="text-sm text-muted-foreground line-clamp-1">{inquiry.content}</p>
                  </div>
                  <div className="flex items-center gap-4 text-sm text-slate-500 shrink-0 border-t sm:border-t-0 sm:border-l border-border pt-3 sm:pt-0 sm:pl-4 mt-1 sm:mt-0">
                    <span className="font-medium text-slate-700">{inquiry.customerName}</span>
                    <span>{formatShortDate(inquiry.createdAt)}</span>
                  </div>
                </Card>
              </Link>
            ))
          ) : (
            <div className="flex flex-col items-center justify-center p-12 bg-card rounded-2xl border border-border border-dashed">
              <div className="w-16 h-16 rounded-full bg-slate-100 flex items-center justify-center mb-4">
                <Inbox className="w-8 h-8 text-slate-400" />
              </div>
              <h3 className="text-lg font-bold">등록된 문의가 없습니다</h3>
              <p className="text-muted-foreground mt-2 text-center max-w-sm text-sm">새로운 고객 문의를 등록하여 관리를 시작해보세요.</p>
            </div>
          )}
        </div>
      </div>

      <Modal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} title="새 CS 문의 등록">
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <Input label="고객명 *" placeholder="홍길동" {...register("customerName")} error={errors.customerName?.message} />
            <Input label="이메일 (선택)" placeholder="hong@example.com" {...register("customerEmail")} error={errors.customerEmail?.message} />
          </div>
          <Input label="문의 제목 *" placeholder="결제 오류가 발생합니다" {...register("title")} error={errors.title?.message} />
          <Textarea label="문의 내용 *" placeholder="상세한 문의 내용을 입력해주세요..." {...register("content")} error={errors.content?.message} rows={6} />
          <div className="pt-4 flex justify-end gap-3">
            <Button type="button" variant="ghost" onClick={() => setIsModalOpen(false)}>취소</Button>
            <Button type="submit" isLoading={createMutation.isPending}>등록하기</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
