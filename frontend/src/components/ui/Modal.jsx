import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { FiX } from 'react-icons/fi';
import cx from './cx';

const SIZES = { sm: 'sm:max-w-md', md: 'sm:max-w-lg', lg: 'sm:max-w-2xl' };

// Open dialogs, topmost last: Escape and Tab only act on the top one.
const openDialogs = [];

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]';

// On a touch screen, focusing a field opens the keyboard over the form, so focus the panel.
const isTouch = () => typeof window.matchMedia === 'function' && !!window.matchMedia('(pointer: coarse)')?.matches;

// A dialog: title bar with a close button, scrolling body, optional sticky footer.
// On phones it opens as a bottom sheet that takes the full width.
// Pass onSubmit to make the whole panel a <form noValidate> (so the footer's submit button
// belongs to it); fields then show their own inline errors, and a stray tap outside the form
// doesn't throw away what was typed.
const Modal = ({ role = 'dialog', title, subtitle, onClose, size = 'md', footer, children, closeLabel = 'Close', onSubmit }) => {
    const titleId = useId();
    const panelRef = useRef(null);
    const Panel = onSubmit ? 'form' : 'div';

    const onCloseRef = useRef(onClose);
    useEffect(() => { onCloseRef.current = onClose; });

    useEffect(() => {
        const panel = panelRef.current;
        const returnTo = document.activeElement;
        openDialogs.push(panel);
        const isTop = () => openDialogs[openDialogs.length - 1] === panel;

        const field = isTouch() ? null
            : panel.querySelector('[data-autofocus], input:not([disabled]), select:not([disabled]), textarea:not([disabled])');
        (field || panel).focus();

        const onKey = (e) => {
            if (!isTop()) return;
            if (e.key === 'Escape') onCloseRef.current?.();
            if (e.key !== 'Tab') return;
            const items = panel.querySelectorAll(FOCUSABLE);
            if (!items.length) return;
            const first = items[0];
            const last = items[items.length - 1];
            if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first.focus();
            }
        };
        document.addEventListener('keydown', onKey);
        const prev = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            openDialogs.splice(openDialogs.indexOf(panel), 1);
            document.removeEventListener('keydown', onKey);
            document.body.style.overflow = prev;
            returnTo?.focus?.();
        };
    }, []);

    return createPortal((
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4">
            <div className="absolute inset-0 bg-gray-900/50" onClick={onSubmit ? undefined : onClose} aria-hidden="true" />
            <Panel
                ref={panelRef}
                {...(onSubmit ? { onSubmit, noValidate: true } : {})}
                role={role}
                tabIndex={-1}
                aria-modal="true"
                aria-labelledby={titleId}
                className={cx(
                    'relative bg-white w-full shadow-2xl flex flex-col max-h-[92vh] focus:outline-none',
                    'rounded-t-2xl sm:rounded-2xl',
                    SIZES[size] || SIZES.md,
                )}
            >
                <div className="flex items-start justify-between gap-4 px-5 sm:px-6 pt-5 pb-4 border-b border-gray-100">
                    <div className="min-w-0">
                        <h2 id={titleId} className="text-lg font-bold text-gray-900">{title}</h2>
                        {subtitle && <p className="text-sm text-gray-500 mt-0.5">{subtitle}</p>}
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label={closeLabel}
                        className="-m-2 w-11 h-11 inline-flex items-center justify-center flex-shrink-0 rounded-lg text-gray-500 hover:text-gray-700 hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                    >
                        <FiX className="w-5 h-5" aria-hidden="true" />
                    </button>
                </div>
                <div className="overflow-y-auto px-5 sm:px-6 py-5 flex-1">{children}</div>
                {footer && (
                    <div className="px-5 sm:px-6 py-4 border-t border-gray-100 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 sm:gap-3">
                        {footer}
                    </div>
                )}
            </Panel>
        </div>
    ), document.body);
};

export default Modal;
