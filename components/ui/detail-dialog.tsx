"use client"

import type { ReactNode } from "react"
import { X } from "lucide-react"

import {
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

type DetailDialogSize = "sm" | "md" | "lg" | "xl" | "workspace"

const sizeClasses: Record<DetailDialogSize, string> = {
  sm: "sm:max-w-lg",
  md: "sm:max-w-xl",
  lg: "sm:max-w-2xl",
  xl: "sm:max-w-4xl",
  workspace:
    "top-0 left-0 right-0 bottom-0 h-[100dvh] max-h-none max-w-none translate-x-0 translate-y-0 rounded-none border-0 ring-0 sm:top-1/2 sm:left-1/2 sm:right-auto sm:bottom-auto sm:h-auto sm:max-h-[90dvh] sm:max-w-[min(64rem,calc(100%-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl sm:border sm:ring-1",
}

/**
 * Shared shell for record detail overlays.
 * Header and footer stay fixed while the body scrolls, including on phones.
 */
function DetailDialogContent({
  size = "md",
  className,
  children,
  ...props
}: React.ComponentProps<typeof DialogContent> & {
  size?: DetailDialogSize
}) {
  return (
    <DialogContent
      showCloseButton={false}
      className={cn(
        "flex max-h-[90dvh] w-full flex-col gap-0 overflow-hidden rounded-xl border border-blue-100/50 bg-white p-0 ring-1 ring-blue-200/40",
        sizeClasses[size],
        className
      )}
      {...props}
    >
      {children}
    </DialogContent>
  )
}

function DetailDialogHeader({
  leading,
  title,
  subtitle,
  badge,
  children,
  className,
}: {
  leading?: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  badge?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 items-start gap-3 border-b border-slate-200/70 px-4 py-4 sm:px-6",
        className
      )}
    >
      {leading}
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <DialogTitle className="flex flex-wrap items-center gap-2 text-base font-bold leading-snug text-slate-900">
              <span className="min-w-0 break-words">{title}</span>
              {badge}
            </DialogTitle>
            {subtitle && (
              <div className="mt-1 text-xs leading-relaxed text-slate-500">
                {subtitle}
              </div>
            )}
          </div>
          <DialogClose
            aria-label="Close"
            className="-mr-1 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </DialogClose>
        </div>
        {children}
      </div>
    </div>
  )
}

function DetailDialogBody({
  className,
  children,
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5",
        className
      )}
    >
      {children}
    </div>
  )
}

function DetailDialogFooter({
  className,
  children,
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex shrink-0 flex-col gap-2 border-t border-slate-200/70 bg-slate-50/50 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:items-center sm:justify-end sm:px-6",
        className
      )}
    >
      {children}
    </div>
  )
}

function DetailSection({
  icon,
  title,
  action,
  className,
  children,
}: {
  icon?: ReactNode
  title: string
  action?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section className={cn("min-w-0", className)}>
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {icon}
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            {title}
          </h3>
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

export {
  DetailDialogContent,
  DetailDialogHeader,
  DetailDialogBody,
  DetailDialogFooter,
  DetailSection,
}
