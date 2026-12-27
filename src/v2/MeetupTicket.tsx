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

/** A data URL: the long press menu of WeChat cannot read a blob address. */
const urlOf = (file: File) =>
  new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });

/** WeChat swallows downloads without a word, so nothing is offered or claimed there that it does not do. */
export const HOLD_THE_PICTURE = '微信内请长按图片转发，或直接截屏。';

function Printed({ ticket }: { ticket: TicketView }) {
  return (
    <>
      {ticket.simulated && <p className="font-bold">演示</p>}
      <h2>
        <FitName>{ticket.place}</FitName>
      </h2>
      <p className="mt-1">{ticket.meetSpot}</p>
      <p className="mt-10 text-display">{ticket.meetAt}</p>
      <div className="mt-10">
        <p>{ticket.waitUntil}</p>
        <p>{ticket.fallback}</p>
        <p>{ticket.mover}</p>
      </div>
      <hr className="mt-8 border-0 border-t-[0.5px] border-ink" />
      <p className="mt-3 text-note text-ink-2">
        {ticket.day} · 核对码 {ticket.code}
      </p>
    </>
  );
}

/** Printed, not decorated: left aligned, one rule, set in the middle of the paper. A screenshot holds the ticket and nothing of the app. */
export function MeetupTicket({ ticket, wechat, onClose }: { ticket: TicketView; wechat: boolean; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  /** The system said it could share and then did not. */
  const [refused, setRefused] = useState(false);
  const actions = useRef<HTMLDivElement>(null);

  // Drawn ahead of the tap: Safari refuses to share when the picture is not ready in time.
  useEffect(() => {
    let open = true;
    void drawTicket(ticket).then(async (blob) => {
      if (!open || !blob) return;
      const made = new File([blob], `les-arcs-${ticket.code}.png`, { type: 'image/png' });
      const url = wechat ? await urlOf(made) : null;
      if (!open) return;
      setImgUrl(url);
      setFile(made);
    });
    return () => {
      open = false;
    };
  }, [ticket, wechat]);

  const shares = !refused && file !== null && navigator.canShare?.({ files: [file] }) === true;
  const byHand = wechat && !shares;
  const send = async () => {
    if (!file) return;
    const files = [file];
    if (shares) {
      try {
        await navigator.share(ticket.message === null ? { files } : { files, text: ticket.message });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    if (wechat) return setRefused(true);
    save(file);
    setReceipt('图片已保存');
  };
  const copy = async (message: string) => setReceipt((await copyText(message, actions.current)) ? '已复制' : '没能自动复制，截屏发给对方。');

  return (
    <Surface title="汇合票" full>
      <div className="my-auto pt-4 pb-8" data-ticket>
        {byHand && imgUrl ? (
          <>
            {/* The picture itself, in place of the words: it can be held down, and it is what the other side will see. */}
            <img src={imgUrl} alt="汇合票" className="live -mx-6 block w-[calc(100%+48px)] max-w-none select-auto [-webkit-touch-callout:default]" />
            <div className="sr-only">
              <Printed ticket={ticket} />
            </div>
          </>
        ) : (
          <Printed ticket={ticket} />
        )}
      </div>
      <p role="status" className="min-h-4.5 text-note text-ink-2">
        {receipt ?? (!byHand ? '' : imgUrl ? HOLD_THE_PICTURE : '截屏发给对方。')}
      </p>
      <div ref={actions} className="flex justify-between gap-x-6">
        {!byHand && (
          <button type="button" className="hit font-bold disabled:opacity-50" disabled={!file} aria-busy={!file} onClick={() => void send()}>
            发送图片
          </button>
        )}
        {ticket.message !== null && (
          <button type="button" className="hit" onClick={() => void copy(ticket.message!)}>
            复制文字
          </button>
        )}
        <button type="button" className="hit ml-auto justify-end" onClick={onClose}>
          关闭
        </button>
      </div>
    </Surface>
  );
}
