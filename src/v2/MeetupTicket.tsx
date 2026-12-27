import { useEffect, useRef, useState } from 'react';
import { copyText } from '@/state/clipboard';
import type { TicketView } from './meetupModel';
import { Surface } from './Surface';
import { FitName } from './text';
import { drawTicket } from './ticketImage';

function save(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Printed, not decorated: left aligned, one rule, a lot of paper. One screenshot holds all of it. */
export function MeetupTicket({ ticket, wechat, onClose }: { ticket: TicketView; wechat: boolean; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const actions = useRef<HTMLDivElement>(null);

  // Drawn ahead of the tap: Safari refuses to share when the picture is not ready in time.
  useEffect(() => {
    let open = true;
    void drawTicket(ticket).then((blob) => {
      if (open && blob) setFile(new File([blob], `les-arcs-${ticket.code}.png`, { type: 'image/png' }));
    });
    return () => {
      open = false;
    };
  }, [ticket]);

  const send = async () => {
    if (!file) return;
    const files = [file];
    if (navigator.canShare?.({ files })) {
      try {
        await navigator.share(ticket.message === null ? { files } : { files, text: ticket.message });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    save(file);
    setReceipt('图片已保存');
  };
  const copy = async (message: string) => setReceipt((await copyText(message, actions.current)) ? '已复制' : '没能自动复制，截屏发给对方。');

  return (
    <Surface title="汇合票" full>
      {ticket.simulated && <p className="font-bold">演示</p>}
      <h2>
        <FitName>{ticket.place}</FitName>
      </h2>
      <p className="mt-1">{ticket.meetSpot}</p>
      <p className="mt-8 text-display">{ticket.meetAt}</p>
      <div className="mt-8">
        <p>{ticket.waitUntil}</p>
        <p>{ticket.fallback}</p>
        <p>{ticket.mover}</p>
      </div>
      <hr className="mt-6 border-0 border-t-[0.5px] border-ink" />
      <p className="mt-3 text-note text-ink-2">
        {ticket.day} · 核对码 {ticket.code}
      </p>
      <div ref={actions} className="mt-4 flex justify-between gap-x-6">
        <button type="button" className="hit font-bold" disabled={!file} onClick={() => void send()}>
          发送图片
        </button>
        {ticket.message !== null && (
          <button type="button" className="hit" onClick={() => void copy(ticket.message!)}>
            复制文字
          </button>
        )}
        <button type="button" className="hit justify-end" onClick={onClose}>
          关闭
        </button>
      </div>
      <p role="status" className="text-note text-ink-2">
        {receipt ?? (wechat ? '截屏发给对方。' : '')}
      </p>
    </Surface>
  );
}
