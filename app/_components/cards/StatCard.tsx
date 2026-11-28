import React from "react";
import Link from "next/link";

export interface StatCardProps {
  label: string;
  value: string | number;
  description?: string;
  icon?: React.ReactNode;
  href?: string;
}

export default function StatCard({
  label,
  value,
  description,
  icon,
  href,
}: StatCardProps) {
  const content = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground font-body">
          {label}
        </span>
        {icon && (
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted/60 text-muted-foreground shrink-0">
            {icon}
          </div>
        )}
      </div>

      <div className="mt-3">
        <div className="text-2xl font-bold tracking-tight text-foreground font-heading">
          {value}
        </div>
        {description && (
          <p className="mt-1 text-xs text-muted-foreground font-body">
            {description}
          </p>
        )}
      </div>
    </>
  );

  const className =
    "block rounded-xl border border-border bg-card p-5 shadow-xs transition-all " +
    (href
      ? "hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      : "");

  return href ? (
    <Link href={href} className={className}>
      {content}
    </Link>
  ) : (
    <div className={className}>{content}</div>
  );
}
