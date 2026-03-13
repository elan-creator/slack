import { useState } from "react";
import { Link } from "wouter";
import { useListInquiries } from "@workspace/api-client-react";
import { Card, Badge, Skeleton, Select } from "@/components/ui";
import { formatShortDate } from "@/lib/utils";
import { Search, Filter, MessageSquare } from "lucide-react";

export default function HistoryPage() {
  const [statusFilter, setStatusFilter] = useState<string>("");
  
  const { data, isLoading } = useListInquiries({ 
    limit: 50, 
    status: statusFilter || undefined 
  });

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display mb-1">CS 히스토리</h1>
          <p className="text-muted-foreground">과거 고객 문의 및 대응 내역을 확인합니다.</p>
        </div>
        
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 bg-white border border-border px-3 rounded-xl h-11">
            <Filter className="w-4 h-4 text-slate-400" />
            <select 
              className="bg-transparent text-sm outline-none font-medium text-slate-700 cursor-pointer"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">모든 상태</option>
              <option value="pending">접수 대기</option>
              <option value="in_progress">처리 중</option>
              <option value="resolved">완료</option>
            </select>
          </div>
        </div>
      </div>

      <div className="grid gap-3">
        {isLoading ? (
          Array(5).fill(0).map((_, i) => <Skeleton key={i} className="h-28 w-full rounded-2xl" />)
        ) : data?.inquiries && data.inquiries.length > 0 ? (
          data.inquiries.map((inquiry) => (
            <Link key={inquiry.id} href={`/inquiries/${inquiry.id}`}>
              <Card className="p-5 hover:border-primary/40 hover:shadow-md transition-all cursor-pointer group">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-3 mb-2">
                      <h3 className="font-semibold text-lg text-slate-900 truncate group-hover:text-primary transition-colors">
                        {inquiry.title}
                      </h3>
                      <Badge status={inquiry.status} className="shrink-0" />
                    </div>
                    <p className="text-sm text-slate-600 line-clamp-2">
                      {inquiry.content}
                    </p>
                  </div>
                  
                  <div className="flex items-center gap-6 md:gap-8 text-sm md:border-l md:border-border md:pl-6 shrink-0 pt-3 md:pt-0 border-t md:border-t-0">
                    <div>
                      <p className="text-xs text-slate-400 mb-0.5">고객명</p>
                      <p className="font-medium text-slate-700">{inquiry.customerName}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-400 mb-0.5">접수일시</p>
                      <p className="font-medium text-slate-700">{formatShortDate(inquiry.createdAt)}</p>
                    </div>
                    {inquiry.aiAnswer && (
                      <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0" title="AI 답변 생성됨">
                        <MessageSquare className="w-4 h-4 text-primary" />
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            </Link>
          ))
        ) : (
          <div className="py-20 text-center text-slate-500 bg-white rounded-2xl border border-dashed">
            <Search className="w-10 h-10 mx-auto mb-4 opacity-30" />
            <p className="font-medium">조건에 맞는 문의 내역이 없습니다.</p>
          </div>
        )}
      </div>
    </div>
  );
}
