import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';

export function ConfirmModal({ open, title = 'Confirm action', message, confirmText = 'Confirm', cancelText = 'Cancel', danger = false, busy = false, onConfirm, onCancel }) {
    if (!open) return null;
    return (
        <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && !busy && onCancel()}>
            <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="confirm-modal-title">
                <div className="sheet-header">
                    <div>
                        <p className="eyebrow">CONFIRMATION</p>
                        <h2 id="confirm-modal-title">{title}</h2>
                    </div>
                    <button type="button" className="icon-button" disabled={busy} onClick={onCancel} aria-label="Close"><X /></button>
                </div>
                <p className="modal-message">{message}</p>
                <div className="modal-actions">
                    <button type="button" className="small-button modal-cancel" disabled={busy} onClick={onCancel}>{cancelText}</button>
                    <button type="button" className={`small-button modal-confirm ${danger ? 'danger' : 'primary-small'}`} disabled={busy} onClick={onConfirm}>
                        {busy ? 'Please wait…' : confirmText}
                    </button>
                </div>
            </div>
        </div>
    );
}

export function FormModal({ open, eyebrow = 'DETAILS', title, subtitle, fields = [], submitText = 'Save', cancelText = 'Cancel', error = '', busy = false, onSubmit, onCancel }) {
    const [values, setValues] = useState({});
    const [localError, setLocalError] = useState('');

    useEffect(() => {
        if (open) {
            const init = {};
            for (const f of fields) init[f.name] = f.value ?? '';
            setValues(init);
            setLocalError('');
        }
    }, [open, fields]);

    if (!open) return null;

    function handleSubmit(e) {
        e.preventDefault();
        for (const f of fields) {
            const val = String(values[f.name] ?? '');
            if (f.required && !val.trim()) {
                setLocalError(`${f.label} is required.`);
                return;
            }
            if (f.minLength && val.length < f.minLength) {
                setLocalError(`${f.label} must be at least ${f.minLength} characters.`);
                return;
            }
            if (f.pattern && !f.pattern.test(val.trim())) {
                setLocalError(f.patternError || `Enter a valid ${f.label.toLowerCase()}.`);
                return;
            }
        }
        setLocalError('');
        onSubmit(values);
    }

    const shownError = localError || error;

    return (
        <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && !busy && onCancel()}>
            <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="form-modal-title">
                <div className="sheet-header">
                    <div>
                        <p className="eyebrow">{eyebrow}</p>
                        <h2 id="form-modal-title">{title}</h2>
                        {subtitle && <p className="muted">{subtitle}</p>}
                    </div>
                    <button type="button" className="icon-button" disabled={busy} onClick={onCancel} aria-label="Close"><X /></button>
                </div>
                <form onSubmit={handleSubmit}>
                    {fields.map(f => (
                        <label className="field" key={f.name}>
                            {f.label}
                            {f.type === 'select' ? (
                                <select
                                    value={values[f.name] ?? ''}
                                    onChange={e => setValues(v => ({ ...v, [f.name]: e.target.value }))}
                                >
                                    {(f.options || []).map(opt => (
                                        <option key={opt} value={opt}>{opt}</option>
                                    ))}
                                </select>
                            ) : (
                                <input
                                    type={f.type || 'text'}
                                    inputMode={f.inputMode}
                                    maxLength={f.maxLength}
                                    placeholder={f.placeholder}
                                    autoFocus={f.autoFocus}
                                    value={values[f.name] ?? ''}
                                    onChange={e => {
                                        const next = f.digitsOnly ? e.target.value.replace(/\D/g, '').slice(0, f.maxLength || 10) : e.target.value;
                                        setValues(v => ({ ...v, [f.name]: next }));
                                    }}
                                />
                            )}
                        </label>
                    ))}
                    {shownError && <p className="form-error">{shownError}</p>}
                    <div className="modal-actions">
                        <button type="button" className="small-button modal-cancel" disabled={busy} onClick={onCancel}>{cancelText}</button>
                        <button type="submit" className="small-button modal-confirm primary-small" disabled={busy}>
                            {busy ? 'Saving…' : submitText}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
