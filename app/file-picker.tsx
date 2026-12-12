'use client';

import { useEffect, useId, useRef, useState } from 'react';

type Props = {
  label: string;
  name: string;
  accept: string;
  required?: boolean;
  multiple?: boolean;
  disabled?: boolean;
  className?: string;
};

export default function FilePicker({ label, name, accept, required, multiple, disabled, className = '' }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const selectionId = useId();
  const [selection, setSelection] = useState('');

  useEffect(() => {
    const field = input.current;
    const form = field?.form;
    function reset() {
      field?.setCustomValidity('');
      setSelection('');
    }
    form?.addEventListener('reset', reset);
    return () => form?.removeEventListener('reset', reset);
  }, []);

  return (
    <div className={`file-picker ${className}`}>
      <span className="file-picker-caption">{label}</span>
      <div className="file-picker-row">
        <span className="file-picker-control">
          <span aria-hidden="true">{multiple ? 'Escolher arquivos' : 'Escolher arquivo'}</span>
          <input
            ref={input}
            type="file"
            name={name}
            accept={accept}
            required={required}
            multiple={multiple}
            disabled={disabled}
            aria-label={`${multiple ? 'Escolher arquivos' : 'Escolher arquivo'} · ${label}`}
            aria-describedby={selectionId}
            onInvalid={event => event.currentTarget.setCustomValidity('Escolha um arquivo.')}
            onChange={event => {
              const field = event.currentTarget;
              field.setCustomValidity('');
              const count = field.files?.length ?? 0;
              setSelection(count > 1 ? `${count} arquivos selecionados` : field.files?.[0]?.name ?? '');
            }}
          />
        </span>
        <span className="file-picker-selection" id={selectionId} role="status">
          {selection || 'Nenhum arquivo selecionado'}
        </span>
      </div>
    </div>
  );
}
