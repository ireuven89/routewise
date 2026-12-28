import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import CityPicker from './CityPicker';
import { LanguageProvider } from '../context/LanguageContext';

const cities = [{ he: 'חיפה', en: 'Haifa' }, { he: 'חדרה', en: 'Hadera' }, { he: 'לוד', en: 'Lod' }];
const Form = () => {
    const [city, setCity] = useState(null);
    return <><CityPicker cities={cities} value={city} onChange={setCity} /><output>{city ? city.en : 'none'}</output><button>Next</button></>;
};
beforeEach(() => {
    localStorage.setItem('language', 'en');
    render(<LanguageProvider><Form /></LanguageProvider>);
});
const input = () => screen.getByRole('combobox');
const chosen = () => screen.getByText(/^(none|Haifa|Hadera|Lod)$/, { selector: 'output' }).textContent;

it('picks with the keyboard, and forgets the choice when the text changes', async () => {
    await userEvent.type(input(), 'ha{ArrowDown}{Enter}');
    expect(chosen()).toBe('Hadera');
    expect(input()).toHaveValue('Hadera');
    expect(screen.queryByRole('option')).not.toBeInTheDocument();

    await userEvent.type(input(), '{Backspace}');
    expect(chosen()).toBe('none');
});

it('picks with a click', async () => {
    await userEvent.type(input(), 'ha');
    await userEvent.click(screen.getByRole('option', { name: 'Haifa' }));
    expect(chosen()).toBe('Haifa');
});

it('accepts a full name typed without picking, but not half of one', async () => {
    await userEvent.type(input(), 'lo');
    await userEvent.click(screen.getByText('Next'));
    expect(chosen()).toBe('none');
    await userEvent.type(input(), 'd');
    await userEvent.click(screen.getByText('Next'));
    expect(chosen()).toBe('Lod');
});

it('says when nothing matches', async () => {
    await userEvent.type(input(), 'zzz');
    expect(screen.getByText(/No town by that name/)).toBeInTheDocument();
});
