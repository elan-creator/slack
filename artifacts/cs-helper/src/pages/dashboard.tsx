import { useState, useRef, useCallback } from "react";
import { Link, useLocation } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useListInquiries, useCreateInquiry } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { getListInquiriesQueryKey } from "@workspace/api-client-react";
import { Button, Card, Input, Textarea, Badge, Modal, Skeleton } from "@/components/ui";
import { formatShortDate, toast } from "@/lib/utils";
import {
  MessageSquarePlus,
  Inbox,
  Clock,
  Activity,
  CheckCircle2,
  ArrowRight,
  ImagePlus,
  X,
  Paperclip,
} from "lucide-react";

const createSchema = z.object({
  customerName: z.string().min(1, "고객명을 입력해주세요"),
  customerEmail: z.string().email("유효한 이메일을 입력해주세요").optional().or(z.literal("")),
  title: z.string().min(1, "제목을 입력해주세요"),
  content: z.string().min(1, "문의 내용을 입력해주세요"),
});
type CreateForm = z.infer<typeof createSchema>;

interface AttachmentItem {
  id: string;
  name: string;
  type: string;
  data: string;
}

const MAX_IMAGES = 5;
const MAX_SIZE_MB = 5;

function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function processImageFile(file: File): Promise<AttachmentItem | null> {
  if (!file.type.startsWith("image/")) return null;
  if (file.size > MAX_SIZE_MB * 1024 * 1024) {
    toast.error(`${file.name}: 파일 크기가 ${MAX_SIZE_MB}MB를 초과합니다.`);
    return null;
  }
  const data = await readFileAsDataURL(file);
  return { id: `${Date.now()}-${Math.random()}`, name: file.name || "image.png", type: file.type, data };
}

export default function Dashboard() {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { data, isLoading } = useListInquiries({ limit: 100 });
  const createMutation = useCreateInquiry();

  const { register, handleSubmit, reset, formState: { errors } } = useForm<CreateForm>({
    resolver: zodResolver(createSchema),
  });

  const addImages = useCallback(async (files: FileList | File[]) => {
    const fileArr = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (fileArr.length === 0) return;

    const remaining = MAX_IMAGES - attachments.length;
    if (remaining <= 0) {
      toast.error(`최대 ${MAX_IMAGES}장까지 첨부할 수 있습니다.`);
      return;
    }

    const toProcess = fileArr.slice(0, remaining);
    const results = await Promise.all(toProcess.map(processImageFile));
    const valid = results.filter(Boolean) as AttachmentItem[];
    if (valid.length > 0) setAttachments((prev) => [...prev, ...valid]);
    if (fileArr.length > remaining) {
      toast.error(`최대 ${MAX_IMAGES}장까지 첨부할 수 있습니다.`);
    }
  }, [attachments.length]);

  const handlePaste = useCallback(async (e: React.ClipboardEvent) => {
    const items = Array.from(e.clipboardData.items);
    const imageItems = items.filter((item) => item.type.startsWith("image/"));
    if (imageItems.length === 0) return;
    e.preventDefault();
    const files = imageItems.map((item) => item.getAsFile()).filter(Boolean) as File[];
    await addImages(files);
  }, [addImages]);

  const handleDragOver = (e: React.DragEvent) => { e.preventDefault(); setIsDragging(true); };
  const handleDragLeave = () => setIsDragging(false);
  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files.length > 0) await addImages(e.dataTransfer.files);
  };

  const removeAttachment = (id: string) => setAttachments((prev) => prev.filter((a) => a.id !== id));

  const resetModal = () => {
    reset();
    setAttachments([]);
    setIsModalOpen(false);
  };

  const onSubmit = (formData: CreateForm) => {
    const payload = {
      ...formData,
      ...(attachments.length > 0 ? { attachments: attachments.map(({ id: _id, ...rest }) => rest) } : {}),
    };
    createMutation.mutate({ data: payload as any }, {
      onSuccess: (res) => {
        toast.success("새 문의가 등록되었습니다.");
        queryClient.invalidateQueries({ queryKey: getListInquiriesQueryKey() });
        resetModal();
        navigate(`/inquiries/${res.id}`);
      },
      onError: () => toast.error("등록에 실패했습니다."),
    });
  };

  const pendingCount = data?.inquiries.filter((i) => i.status === "pending").length || 0;
  const inProgressCount = data?.inquiries.filter((i) => i.status === "in_progress").length || 0;
  const resolvedCount = data?.inquiries.filter((i) => i.status === "resolved").length || 0;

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

      {/* ── 문의 등록 모달 ── */}
      <Modal isOpen={isModalOpen} onClose={resetModal} title="새 CS 문의 등록">
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" onPaste={handlePaste}>
          <div className="grid grid-cols-2 gap-4">
            <Input label="고객명 *" placeholder="홍길동" {...register("customerName")} error={errors.customerName?.message} />
            <Input label="이메일 (선택)" placeholder="hong@example.com" {...register("customerEmail")} error={errors.customerEmail?.message} />
          </div>
          <Input label="문의 제목 *" placeholder="결제 오류가 발생합니다" {...register("title")} error={errors.title?.message} />
          <Textarea
            label="문의 내용 *"
            placeholder="상세한 문의 내용을 입력해주세요... (이미지는 Ctrl+V로 바로 붙여넣기 가능)"
            {...register("content")}
            error={errors.content?.message}
            rows={5}
          />

          {/* ── 이미지 첨부 영역 ── */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-slate-700 flex items-center gap-1.5">
                <Paperclip className="w-4 h-4 text-slate-500" />
                이미지 첨부 <span className="text-slate-400 font-normal text-xs">({attachments.length}/{MAX_IMAGES})</span>
              </label>
              {attachments.length > 0 && (
                <button
                  type="button"
                  onClick={() => setAttachments([])}
                  className="text-xs text-slate-400 hover:text-red-500 transition-colors"
                >
                  전체 삭제
                </button>
              )}
            </div>

            {/* Drop zone */}
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`
                relative flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed cursor-pointer transition-all select-none py-5
                ${isDragging
                  ? "border-primary bg-primary/5 scale-[1.01]"
                  : "border-slate-200 bg-slate-50 hover:border-primary/50 hover:bg-primary/3"
                }
                ${attachments.length >= MAX_IMAGES ? "pointer-events-none opacity-40" : ""}
              `}
            >
              <ImagePlus className={`w-7 h-7 ${isDragging ? "text-primary" : "text-slate-400"}`} />
              <p className="text-sm text-slate-500 text-center leading-tight">
                <span className="font-medium text-primary">클릭</span>하거나 이미지를 여기로 드래그<br />
                <span className="text-xs text-slate-400">또는 텍스트 입력 중 Ctrl+V / Cmd+V로 붙여넣기</span>
              </p>
              <p className="text-[11px] text-slate-400">PNG, JPG, GIF, WEBP · 최대 {MAX_SIZE_MB}MB · {MAX_IMAGES}장</p>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => { if (e.target.files) addImages(e.target.files); e.target.value = ""; }}
              />
            </div>

            {/* Thumbnails */}
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {attachments.map((att) => (
                  <div key={att.id} className="relative group rounded-lg overflow-hidden border border-border shadow-sm w-20 h-20">
                    <img src={att.data} alt={att.name} className="w-full h-full object-cover" />
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors" />
                    <button
                      type="button"
                      onClick={() => removeAttachment(att.id)}
                      className="absolute top-1 right-1 w-5 h-5 rounded-full bg-red-500 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow-md"
                    >
                      <X className="w-3 h-3" />
                    </button>
                    <div className="absolute bottom-0 left-0 right-0 bg-black/50 text-white text-[9px] px-1 py-0.5 truncate opacity-0 group-hover:opacity-100 transition-opacity">
                      {att.name}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-2 flex justify-end gap-3">
            <Button type="button" variant="ghost" onClick={resetModal}>취소</Button>
            <Button type="submit" isLoading={createMutation.isPending}>
              등록하기
              {attachments.length > 0 && (
                <span className="ml-1.5 text-xs opacity-80">+{attachments.length}장</span>
              )}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
