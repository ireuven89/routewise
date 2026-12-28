import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { FiAlertCircle, FiCheckCircle, FiX } from 'react-icons/fi';
import { useLanguage } from '../../context/LanguageContext';
import Button from './Button';
import Field, { Input } from './Field';
import Modal from './Modal';
import cx from './cx';

// Messages and questions that used to be browser alert / confirm / prompt boxes.
//
//   const { notify, confirm, prompt } = useFeedback();
//   notify.success(text); notify.error(text);
//   if (!(await confirm(question, { confirmLabel, danger }))) return;
//   const value = await prompt(question, defaultValue, { confirmLabel, inputMode }); // null = cancelled
//
// Outside a FeedbackProvider they fall back to the browser's own boxes.
const nativeFeedback = {
    notify: { success: () => {}, error: (message) => window.alert(message) },
    confirm: async (message) => window.confirm(message),
    prompt: async (message, defaultValue) =>
        (defaultValue === undefined ? window.prompt(message) : window.prompt(message, defaultValue)),
};

const FeedbackContext = createContext(nativeFeedback);

export const useFeedback = () => useContext(FeedbackContext);

const TOAST_MS = { success: 4000, error: 8000 };

const Toast = ({ toast, onDismiss, closeLabel }) => {
    const { id, tone } = toast;
    useEffect(() => {
        const timer = setTimeout(() => onDismiss(id), TOAST_MS[tone]);
        return () => clearTimeout(timer);
    }, [id, tone, onDismiss]);
    const Icon = tone === 'error' ? FiAlertCircle : FiCheckCircle;
    return (
        <div role={tone === 'error' ? 'alert' : 'status'}
            className={cx('pointer-events-auto flex items-start gap-3 w-full sm:w-auto sm:max-w-md rounded-xl ps-4 pe-2 py-2 text-sm font-medium text-white shadow-lg',
                tone === 'error' ? 'bg-danger-700' : 'bg-gray-900')}>
            <Icon className="w-5 h-5 my-2 flex-shrink-0" aria-hidden="true" />
            <p className="flex-1 py-2">{toast.message}</p>
            <button type="button" onClick={() => onDismiss(id)} aria-label={closeLabel}
                className="w-9 h-9 inline-flex items-center justify-center rounded-lg hover:bg-white/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
                <FiX className="w-4 h-4" aria-hidden="true" />
            </button>
        </div>
    );
};

const Question = ({ request, onAnswer }) => {
    const { t } = useLanguage();
    const { kind, message, options } = request;
    const [value, setValue] = useState(request.defaultValue ?? '');
    const isPrompt = kind === 'prompt';
    const cancel = () => onAnswer(isPrompt ? null : false);
    const accept = () => onAnswer(isPrompt ? value : true);
    return (
        <Modal
            role={isPrompt ? 'dialog' : 'alertdialog'}
            size="sm"
            title={options.title || (isPrompt ? message : t('common.areYouSure'))}
            closeLabel={t('common.close')}
            onClose={cancel}
            onSubmit={isPrompt ? (e) => { e.preventDefault(); accept(); } : undefined}
            footer={(
                <>
                    <Button variant="secondary" onClick={cancel}>{options.cancelLabel || t('common.cancel')}</Button>
                    <Button variant={options.danger ? 'danger' : 'primary'} type={isPrompt ? 'submit' : 'button'}
                        onClick={isPrompt ? undefined : accept}>
                        {options.confirmLabel || t('common.confirm')}
                    </Button>
                </>
            )}
        >
            {isPrompt ? (
                <Field label={options.title ? message : options.inputLabel}>
                    <Input value={value} onChange={(e) => setValue(e.target.value)} inputMode={options.inputMode}
                        aria-label={options.title || options.inputLabel ? undefined : message} />
                </Field>
            ) : (
                <p className="text-sm text-gray-700 whitespace-pre-line">{message}</p>
            )}
        </Modal>
    );
};

export const FeedbackProvider = ({ children }) => {
    const { t } = useLanguage();
    const [toasts, setToasts] = useState([]);
    const [request, setRequest] = useState(null);
    const nextId = useRef(1);

    const dismiss = useCallback((id) => setToasts((list) => list.filter((x) => x.id !== id)), []);

    const api = useMemo(() => {
        const push = (tone) => (message) => {
            const id = nextId.current++;
            setToasts((list) => [...list.slice(-2), { id, tone, message }]);
        };
        const ask = (req) => new Promise((resolve) => {
            setRequest({ ...req, id: nextId.current++, resolve });
        });
        return {
            notify: { success: push('success'), error: push('error') },
            confirm: (message, options = {}) => ask({ kind: 'confirm', message, options }),
            prompt: (message, defaultValue, options = {}) => ask({ kind: 'prompt', message, defaultValue, options }),
        };
    }, []);

    const answer = (value) => {
        request.resolve(value);
        setRequest(null);
    };

    return (
        <FeedbackContext.Provider value={api}>
            {children}
            {request && <Question key={request.id} request={request} onAnswer={answer} />}
            <div className="fixed z-[60] inset-x-4 bottom-20 lg:bottom-6 flex flex-col items-center gap-2 pointer-events-none">
                {toasts.map((toast) => (
                    <Toast key={toast.id} toast={toast} onDismiss={dismiss} closeLabel={t('common.close')} />
                ))}
            </div>
        </FeedbackContext.Provider>
    );
};
