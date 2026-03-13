import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { format } from "date-fns";
import { ko } from "date-fns/locale";
import { useState, useEffect } from "react";

// Standard class merging
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Date formatting
export function formatDate(dateStr: string) {
  if (!dateStr) return "";
  return format(new Date(dateStr), "yyyy년 MM월 dd일 HH:mm", { locale: ko });
}

export function formatShortDate(dateStr: string) {
  if (!dateStr) return "";
  return format(new Date(dateStr), "MM.dd HH:mm", { locale: ko });
}

// Minimalist Global Toast System
export type ToastType = "success" | "error" | "info";
export interface Toast {
  id: number;
  message: string;
  type: ToastType;
}

let toasts: Toast[] = [];
let listeners: Array<() => void> = [];

export const toast = {
  success: (message: string) => addToast(message, "success"),
  error: (message: string) => addToast(message, "error"),
  info: (message: string) => addToast(message, "info"),
};

function addToast(message: string, type: ToastType) {
  const id = Date.now();
  toasts = [...toasts, { id, message, type }];
  listeners.forEach((l) => l());
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id);
    listeners.forEach((l) => l());
  }, 4000);
}

export function useToasts() {
  const [currentToasts, setCurrentToasts] = useState<Toast[]>(toasts);
  useEffect(() => {
    const listener = () => setCurrentToasts(toasts);
    listeners.push(listener);
    return () => {
      listeners = listeners.filter((l) => l !== listener);
    };
  }, []);
  return currentToasts;
}
