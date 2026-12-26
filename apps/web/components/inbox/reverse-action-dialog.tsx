'use client';

import { useState, useRef, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';

export interface ReverseActionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  diff?: React.ReactNode;
  actionLabel: string;
  /** Placeholder for the reason field; defaults to a generic "why revert". */
  reasonPlaceholder?: string;
  /** Label of the text field; defaults to "Reason (required)". */
  reasonLabel?: string;
  /** Allow confirming with an empty field. */
  reasonOptional?: boolean;
  destructive?: boolean;
  /** Reject to keep the dialog open with a message. */
  onConfirm: (reason: string) => Promise<void>;
}

export function ReverseActionDialog({
  open, onOpenChange, title, description, diff, actionLabel, reasonPlaceholder, reasonLabel, reasonOptional = false, destructive, onConfirm,
}: ReverseActionDialogProps) {
  const t = useTranslations('inbox.reverseDialog');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) {
      setReason('');
      setFailed(false);
      setTimeout(() => textareaRef.current?.focus(), 0);
    }
  }, [open]);

  const trimmed = reason.trim();
  const canSubmit = (reasonOptional || trimmed.length >= 1) && !submitting;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setFailed(false);
    try {
      await onConfirm(trimmed);
      onOpenChange(false);
    } catch {
      setFailed(true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {diff && <div className="my-4 rounded-md border bg-muted/40 p-3 text-sm">{diff}</div>}
        <div className="space-y-2">
          <Label htmlFor="reverse-reason">{reasonLabel ?? t('reason')}</Label>
          <Textarea
            ref={textareaRef}
            id="reverse-reason"
            placeholder={reasonPlaceholder ?? (reasonLabel ? undefined : t('placeholder'))}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
          />
          {failed && <p role="alert" className="text-sm text-destructive">{t('failed')}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            {t('cancel')}
          </Button>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            disabled={!canSubmit}
            onClick={handleSubmit}
          >
            {submitting ? t('working') : actionLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
