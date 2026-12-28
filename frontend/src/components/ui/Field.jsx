import { Children, cloneElement, forwardRef, isValidElement, useId } from 'react';
import cx from './cx';

const controlBase = 'block w-full rounded-xl border bg-white px-3 text-base sm:text-sm text-gray-900 placeholder:text-gray-500 transition-colors '
    + 'focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 disabled:bg-gray-50 disabled:text-gray-500';
const controlState = (invalid) => (invalid ? 'border-danger focus:border-danger focus:ring-danger/20' : 'border-gray-300');

export const Input = forwardRef(({ invalid, className, ...rest }, ref) => (
    <input ref={ref} aria-invalid={invalid || undefined}
        className={cx(controlBase, 'h-11', controlState(invalid), className)} {...rest} />
));
Input.displayName = 'Input';

export const Select = forwardRef(({ invalid, className, children, ...rest }, ref) => (
    <select ref={ref} aria-invalid={invalid || undefined}
        className={cx(controlBase, 'h-11 pe-8', controlState(invalid), className)} {...rest}>
        {children}
    </select>
));
Select.displayName = 'Select';

export const Textarea = forwardRef(({ invalid, className, rows = 3, ...rest }, ref) => (
    <textarea ref={ref} rows={rows} aria-invalid={invalid || undefined}
        className={cx(controlBase, 'py-2.5 resize-y', controlState(invalid), className)} {...rest} />
));
Textarea.displayName = 'Textarea';

// A label, one control, and an optional hint or inline error under it. The control gets the
// id / aria wiring automatically, so the label is its accessible name.
const Field = ({ label, required, hint, error, id, className, children }) => {
    const autoId = useId();
    const controlId = id || autoId;
    const hintId = hint ? `${controlId}-hint` : undefined;
    const errorId = error ? `${controlId}-error` : undefined;
    const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

    const child = Children.only(children);
    const control = isValidElement(child)
        ? cloneElement(child, {
            id: child.props.id || controlId,
            'aria-describedby': describedBy,
            required: child.props.required ?? required,
            // Our Input/Select/Textarea take `invalid`; plain DOM elements get aria-invalid.
            ...(typeof child.type === 'string'
                ? { 'aria-invalid': child.props['aria-invalid'] ?? (error ? true : undefined) }
                : { invalid: child.props.invalid ?? !!error }),
        })
        : child;

    return (
        <div className={className}>
            {label && (
                <label htmlFor={controlId} className="block text-sm font-medium text-gray-700 mb-1.5">
                    {label}
                    {required && <span className="text-danger ms-0.5" aria-hidden="true">*</span>}
                </label>
            )}
            {control}
            {error ? (
                <p id={errorId} role="alert" className="mt-1.5 text-sm font-medium text-danger-700">{error}</p>
            ) : hint ? (
                <p id={hintId} className="mt-1.5 text-xs text-gray-500">{hint}</p>
            ) : null}
        </div>
    );
};

export default Field;
