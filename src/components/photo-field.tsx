'use client';
import { Camera, ImagePlus } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';

/** The photo itself is the picker: a real file input stays focusable inside its label. */
export function PhotoField({
  label,
  hint,
  hintId,
  shape = 'wide',
  children,
  ...input
}: {
  label: string;
  hint: string;
  hintId: string;
  shape?: 'round' | 'wide';
  // Current photo (decorative here) or a placeholder.
  children: ReactNode;
} & Omit<ComponentProps<'input'>, 'type' | 'accept' | 'children'>) {
  return (
    <div className={`photo-field ${shape}`}>
      <label className="photo-pick">
        <span className="sr-only">{label}</span>
        {children}
        <span className="photo-pick-badge" aria-hidden="true">
          <Camera size={18} />
        </span>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          aria-describedby={hintId}
          {...input}
        />
      </label>
      <small id={hintId}>{hint}</small>
    </div>
  );
}

/** Home image: previews the chosen file before it is saved with the rest of the form. */
export function HomeImageField({
  image,
  label,
  hint,
  removeLabel,
}: {
  image?: string | null;
  label: string;
  hint: string;
  // Present only when there is a stored image to remove.
  removeLabel?: string;
}) {
  const [preview, setPreview] = useState<string | null>(null);
  const [remove, setRemove] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  // A saved form resets its fields: the preview has to follow them.
  useEffect(() => {
    const form = input.current?.form;
    const reset = () => {
      setPreview(null);
      setRemove(false);
    };
    form?.addEventListener('reset', reset);
    return () => form?.removeEventListener('reset', reset);
  }, []);
  const visible = preview ?? (remove ? null : image);
  return (
    <>
      <PhotoField
        ref={input}
        name="image"
        label={label}
        hint={hint}
        hintId="home-image-hint"
        onChange={(event) => {
          const file = event.target.files?.[0];
          setPreview(file ? URL.createObjectURL(file) : null);
          if (file) setRemove(false);
        }}
      >
        {visible ? (
          <img src={visible} alt="" />
        ) : (
          <span className="photo-empty">
            <ImagePlus size={28} aria-hidden="true" />
            <span aria-hidden="true">{label}</span>
          </span>
        )}
      </PhotoField>
      {removeLabel && (
        <label className="checkbox">
          <input
            name="remove_image"
            type="checkbox"
            checked={remove}
            onChange={(event) => {
              setRemove(event.target.checked);
              if (event.target.checked) {
                setPreview(null);
                if (input.current) input.current.value = '';
              }
            }}
          />
          {removeLabel}
        </label>
      )}
    </>
  );
}
