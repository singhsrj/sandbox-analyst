"use client";

import { DatabaseIcon } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ConnectionPublic } from "@/lib/types";

const SAMPLE = "sample";

interface ProfileSourceChooserProps {
  /** null = the sample data. */
  value: string | null;
  /** Saved databases (not in the recycle bin). */
  sources: ConnectionPublic[];
  onChange: (connectionId: string | null) => void;
}

/** Which data the Data profile describes: the sample, or one of the person's own databases. */
export function ProfileSourceChooser({ value, sources, onChange }: ProfileSourceChooserProps) {
  const current = value && sources.some((s) => s.connection_id === value) ? value : SAMPLE;
  return (
    <div className="flex min-w-0 items-center gap-2 border-b px-4 py-2 text-xs text-muted-foreground">
      <span aria-hidden="true">Showing</span>
      <Select value={current} onValueChange={(v) => onChange(v === SAMPLE ? null : v)}>
        <SelectTrigger size="sm" aria-label="Data to profile" className="max-w-[16rem] min-w-0 rounded-sm text-xs text-foreground">
          <DatabaseIcon aria-hidden="true" />
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={SAMPLE}>Sample data</SelectItem>
          {sources.map((s) => (
            <SelectItem key={s.connection_id} value={s.connection_id}>
              {s.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
