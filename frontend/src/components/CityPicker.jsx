import { useEffect, useId, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { findCity, searchCities } from '../utils/cities';
import { Input } from './ui';
import cx from './ui/cx';

// Type part of a town's name and pick it from the suggestions. value is a city or null;
// onTextChange hears what is typed, so a form can tell an unfinished choice from an empty one.
const CityPicker = ({ cities, value, onChange, onTextChange, ...inputProps }) => {
    const { t, language } = useLanguage();
    const listId = useId();
    const [text, setText] = useState(value ? value[language] : '');
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(0);

    const suggestions = open ? searchCities(cities, text) : [];
    const current = suggestions[Math.min(active, suggestions.length - 1)];
    const optionId = (city) => `${listId}-${cities.indexOf(city)}`;

    useEffect(() => {
        if (value) setText(value[language]);
    }, [value, language]);

    const pick = (city) => {
        setText(city[language]);
        setOpen(false);
        onChange(city);
    };

    const handleChange = (e) => {
        setText(e.target.value);
        onTextChange?.(e.target.value);
        setActive(0);
        setOpen(true);
        if (value) onChange(null); // what is typed is no longer the chosen town
    };

    const handleKeyDown = (e) => {
        if (e.key === 'Escape') setOpen(false);
        if (!current) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const step = e.key === 'ArrowDown' ? 1 : -1;
            setActive((suggestions.indexOf(current) + step + suggestions.length) % suggestions.length);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            pick(current);
        }
    };

    // A full name typed without picking it counts too.
    const handleBlur = () => {
        setOpen(false);
        const typed = !value && findCity(cities, text);
        if (typed) pick(typed);
    };

    const noMatch = open && text.trim() && cities.length > 0 && suggestions.length === 0;
    return (
        <div className="relative">
            <Input {...inputProps} role="combobox" autoComplete="off" value={text}
                placeholder={t('findService.cityPlaceholder')}
                aria-autocomplete="list" aria-expanded={suggestions.length > 0} aria-controls={listId}
                aria-activedescendant={current ? optionId(current) : undefined}
                onChange={handleChange} onKeyDown={handleKeyDown} onBlur={handleBlur} />
            <ul id={listId} role="listbox" aria-label={t('findService.city')} hidden={suggestions.length === 0}
                className="absolute inset-x-0 top-full mt-1 z-20 max-h-72 overflow-y-auto bg-white rounded-xl border border-gray-200 shadow-lg py-1">
                {suggestions.map((city) => (
                    // mousedown would blur the input and close the list before the click.
                    <li key={optionId(city)} id={optionId(city)} role="option" aria-selected={city === current}
                        onMouseDown={(e) => e.preventDefault()} onClick={() => pick(city)}
                        className={cx('px-3 min-h-[2.75rem] flex items-center text-sm text-gray-900 cursor-pointer hover:bg-gray-50', city === current && 'bg-brand-50')}>
                        {city[language]}
                    </li>
                ))}
            </ul>
            {noMatch && <p role="status" className="mt-1.5 text-sm text-gray-600">{t('findService.cityNotFound')}</p>}
        </div>
    );
};

export default CityPicker;
