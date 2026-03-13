import React from "react";
import { cn, useToasts } from "@/lib/utils";
import { motion, AnimatePresence } from "framer-motion";
import { CheckCircle2, AlertCircle, Info, X, ChevronDown, Loader2 } from "lucide-react";

// Re-export for convenience
export { toast, useToasts } from "@/lib/utils";

// ToastProvider is a no-op wrapper since we use module-level toast state
export function ToastProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

// --- BUTTON ---
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "outline" | "ghost" | "destructive";
  size?: "sm" | "md" | "lg" | "icon";
  isLoading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "md", isLoading, children, disabled, ...props }, ref) => {
    const variants = {
      primary: "bg-primary text-primary-foreground shadow-sm shadow-primary/25 hover:bg-primary/90 hover:shadow-md active:translate-y-px",
      secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
      outline: "border-2 border-border bg-transparent hover:bg-slate-50 text-slate-700",
      ghost: "bg-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900",
      destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
    };
    const sizes = {
      sm: "h-9 px-4 text-xs rounded-lg",
      md: "h-11 px-5 text-sm rounded-xl",
      lg: "h-14 px-8 text-base rounded-2xl",
      icon: "h-11 w-11 p-0 flex items-center justify-center rounded-xl",
    };

    return (
      <button
        ref={ref}
        disabled={disabled || isLoading}
        className={cn(
          "inline-flex items-center justify-center font-medium transition-all duration-200 outline-none focus-visible:ring-4 focus-visible:ring-primary/20 disabled:opacity-50 disabled:pointer-events-none",
          variants[variant],
          sizes[size],
          className
        )}
        {...props}
      >
        {isLoading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
        {children}
      </button>
    );
  }
);
Button.displayName = "Button";

// --- CARD ---
export function Card({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("bg-card border border-border/60 shadow-sm shadow-slate-200/50 rounded-2xl overflow-hidden", className)} {...props}>
      {children}
    </div>
  );
}
export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-6 py-5 border-b border-border/40 bg-slate-50/50", className)} {...props} />;
}
export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-6", className)} {...props} />;
}

// --- INPUTS ---
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { label?: string; error?: string }>(
  ({ className, label, error, ...props }, ref) => (
    <div className="w-full space-y-1.5">
      {label && <label className="text-sm font-medium text-slate-700 ml-1">{label}</label>}
      <input
        ref={ref}
        className={cn(
          "w-full px-4 py-3 rounded-xl border border-border bg-card text-sm placeholder:text-muted-foreground outline-none transition-all hover:border-primary/40 focus:border-primary focus:ring-4 focus:ring-primary/10",
          error && "border-destructive focus:border-destructive focus:ring-destructive/10",
          className
        )}
        {...props}
      />
      {error && <p className="text-xs text-destructive ml-1">{error}</p>}
    </div>
  )
);
Input.displayName = "Input";

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string; error?: string }>(
  ({ className, label, error, ...props }, ref) => (
    <div className="w-full space-y-1.5">
      {label && <label className="text-sm font-medium text-slate-700 ml-1">{label}</label>}
      <textarea
        ref={ref}
        className={cn(
          "w-full px-4 py-3 rounded-xl border border-border bg-card text-sm placeholder:text-muted-foreground outline-none transition-all hover:border-primary/40 focus:border-primary focus:ring-4 focus:ring-primary/10 resize-y min-h-[100px]",
          error && "border-destructive focus:border-destructive focus:ring-destructive/10",
          className
        )}
        {...props}
      />
      {error && <p className="text-xs text-destructive ml-1">{error}</p>}
    </div>
  )
);
Textarea.displayName = "Textarea";

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement> & { label?: string }>(
  ({ className, label, children, ...props }, ref) => (
    <div className="w-full space-y-1.5">
      {label && <label className="text-sm font-medium text-slate-700 ml-1">{label}</label>}
      <div className="relative">
        <select
          ref={ref}
          className={cn(
            "w-full appearance-none px-4 py-3 pr-10 rounded-xl border border-border bg-card text-sm font-medium outline-none transition-all hover:border-primary/40 focus:border-primary focus:ring-4 focus:ring-primary/10 cursor-pointer",
            className
          )}
          {...props}
        >
          {children}
        </select>
        <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
      </div>
    </div>
  )
);
Select.displayName = "Select";

// --- BADGE ---
export function Badge({ status, className }: { status: "pending" | "in_progress" | "resolved"; className?: string }) {
  const styles = {
    pending: "bg-amber-100 text-amber-800 border-amber-200",
    in_progress: "bg-blue-100 text-blue-800 border-blue-200",
    resolved: "bg-emerald-100 text-emerald-800 border-emerald-200",
  };
  const labels = {
    pending: "접수 대기",
    in_progress: "처리 중",
    resolved: "완료됨",
  };
  
  return (
    <span className={cn("px-2.5 py-1 rounded-full text-xs font-semibold border", styles[status], className)}>
      {labels[status]}
    </span>
  );
}

// --- MODAL DIALOG ---
export function Modal({ isOpen, onClose, title, children }: { isOpen: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50"
            onClick={onClose}
          />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="bg-card w-full max-w-lg rounded-3xl shadow-2xl shadow-slate-900/10 pointer-events-auto overflow-hidden border border-border/50 flex flex-col max-h-[90vh]"
            >
              <div className="px-6 py-5 border-b border-border flex items-center justify-between bg-slate-50/50">
                <h2 className="text-lg font-bold font-display">{title}</h2>
                <button onClick={onClose} className="p-2 rounded-full hover:bg-slate-200/50 transition-colors text-slate-500">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-6 overflow-y-auto">
                {children}
              </div>
            </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}

// --- GLOBAL TOASTER ---
export function Toaster() {
  const currentToasts = useToasts();
  return (
    <div className="fixed bottom-4 right-4 z-[100] flex flex-col gap-2 max-w-sm w-full pointer-events-none">
      <AnimatePresence>
        {currentToasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: 20, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.9 }}
            className={cn(
              "flex items-center gap-3 p-4 rounded-2xl shadow-xl border pointer-events-auto",
              t.type === "success" ? "bg-emerald-50 border-emerald-200 text-emerald-900" :
              t.type === "error" ? "bg-red-50 border-red-200 text-red-900" :
              "bg-white border-border text-slate-900"
            )}
          >
            {t.type === "success" && <CheckCircle2 className="w-5 h-5 text-emerald-500" />}
            {t.type === "error" && <AlertCircle className="w-5 h-5 text-red-500" />}
            {t.type === "info" && <Info className="w-5 h-5 text-blue-500" />}
            <p className="text-sm font-medium">{t.message}</p>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

// --- SKELETON ---
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse bg-slate-200 rounded-xl", className)} />;
}
