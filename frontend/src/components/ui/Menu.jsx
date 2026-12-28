import { useEffect, useRef, useState } from 'react';
import { FiMoreHorizontal } from 'react-icons/fi';
import cx from './cx';

// A "⋯" button that opens a small list of secondary actions (Edit, Delete, ...).
// items: [{ label, onClick, danger }]
const Menu = ({ label, items }) => {
    const [open, setOpen] = useState(false);
    const ref = useRef(null);

    useEffect(() => {
        if (!open) return undefined;
        const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
        const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('mousedown', onDoc);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onDoc);
            document.removeEventListener('keydown', onKey);
        };
    }, [open]);

    return (
        <div className="relative" ref={ref}>
            <button
                type="button"
                aria-label={label}
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={() => setOpen((o) => !o)}
                className="w-11 h-11 sm:w-9 sm:h-9 inline-flex items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
                <FiMoreHorizontal className="w-5 h-5" aria-hidden="true" />
            </button>
            {open && (
                <div role="menu" className="absolute end-0 top-full mt-1 z-20 min-w-[10rem] bg-white rounded-xl border border-gray-200 shadow-lg py-1">
                    {items.map((item) => (
                        <button
                            key={item.label}
                            type="button"
                            role="menuitem"
                            onClick={() => { setOpen(false); item.onClick(); }}
                            className={cx(
                                'block w-full text-start px-4 py-3 sm:py-2.5 text-sm hover:bg-gray-50 focus:outline-none focus-visible:bg-gray-50',
                                item.danger ? 'text-danger' : 'text-gray-700',
                            )}
                        >
                            {item.label}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
};

export default Menu;
