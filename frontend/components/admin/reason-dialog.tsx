"use client";

import { useState } from "react";
import { Button, type ButtonTone } from "@/components/ui/button";
import { TextArea } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";

// asks for a written reason (suspend, reject, block...) before running an action
export function ReasonDialog({
  open,
  title,
  label = "Reason",
  hint,
  confirm,
  tone = "danger",
  busy,
  minLength = 3,
  required = true,
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  label?: string;
  hint?: string;
  confirm: string;
  tone?: ButtonTone;
  busy?: boolean;
  minLength?: number;
  required?: boolean;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <Modal
      open={open}
      onClose={() => {
        setReason("");
        onClose();
      }}
      title={title}
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(reason.trim());
        }}
      >
        <TextArea
          label={label}
          hint={hint}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          required={required}
          minLength={required ? minLength : undefined}
          maxLength={500}
        />
        <div className="flex justify-end gap-2">
          <Button tone="paper" onClick={onClose}>
            Never mind
          </Button>
          <Button type="submit" tone={tone} busy={busy}>
            {confirm}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
