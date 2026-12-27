import { useEffect, useRef, useState } from "react";
import { texts, useTexts } from "../i18n";
import { readyToSend } from "../lib/photo";
import { Icon } from "./Icon";
import { toast } from "./toast";

interface PhotoButtonProps {
  label: string;
  className?: string;
  disabled?: boolean;
  /** Told as soon as a photo is chosen. Gives it once it is ready, or null if it can't be read. */
  onChosen?: (coming: Promise<Blob | null>) => void;
  onPhoto: (photo: Blob) => Promise<unknown> | void;
}

/** Opens the phone's own chooser, and hands over the photo ready to send. */
export function PhotoButton({ label, className, disabled, onChosen, onPhoto }: PhotoButtonProps) {
  const { recipe: say } = useTexts();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function take(file: File) {
    setBusy(true);
    const coming = readyToSend(file).catch(() => null);
    onChosen?.(coming);
    const photo = await coming;
    if (photo) await onPhoto(photo);
    else toast(texts().recipe.badPhoto);
    setBusy(false);
  }
  return (
    <>
      <button type="button" className={className} disabled={disabled || busy} onClick={() => input.current?.click()}>
        <Icon name="camera" size={className ? 20 : 24} /> {busy ? say.sending : label}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        aria-label={say.photoLabel}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void take(file);
        }}
      />
    </>
  );
}

/** Photos are opened one at a time: a whole file of them at once is more than a phone can hold. */
let opening: Promise<unknown> = Promise.resolve();

/** A photo that isn't sent yet. On a canvas, as the page's rules let no picture in from anywhere but the server. */
export function Thumb({ photo, className, onUnreadable }: { photo: Blob; className?: string; onUnreadable?: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const failed = useRef(onUnreadable);
  failed.current = onUnreadable;
  useEffect(() => {
    let gone = false;
    opening = opening.then(async () => {
      if (gone) return;
      try {
        const image = await createImageBitmap(photo, { resizeWidth: 480, resizeQuality: "medium" });
        if (!gone && canvas.current) {
          canvas.current.width = image.width;
          canvas.current.height = image.height;
          canvas.current.getContext("2d")!.drawImage(image, 0, 0);
        }
        image.close();
      } catch {
        if (!gone) failed.current?.();
      }
    });
    return () => {
      gone = true;
    };
  }, [photo]);
  return <canvas ref={canvas} className={className} aria-hidden="true" />;
}
