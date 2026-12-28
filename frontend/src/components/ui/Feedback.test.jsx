import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';

import { FeedbackProvider, useFeedback } from './Feedback';
import { LanguageProvider } from '../../context/LanguageContext';

const Probe = () => {
    const { notify, confirm, prompt } = useFeedback();
    const [answer, setAnswer] = useState('none');
    return (
        <>
            <button onClick={() => notify.success('Saved it')}>toast</button>
            <button onClick={async () => setAnswer(String(await confirm('Delete it?', { danger: true, confirmLabel: 'Delete' })))}>ask</button>
            <button onClick={async () => setAnswer(String(await prompt('How much?', '60')))}>amount</button>
            <output>{answer}</output>
        </>
    );
};

beforeEach(() => {
    localStorage.setItem('language', 'en');
    render(<LanguageProvider><FeedbackProvider><Probe /></FeedbackProvider></LanguageProvider>);
});

it('shows a success message', async () => {
    userEvent.click(screen.getByRole('button', { name: 'toast' }));
    expect(await screen.findByText('Saved it')).toBeInTheDocument();
});

it('resolves true on confirm and false on cancel or Escape', async () => {
    userEvent.click(screen.getByRole('button', { name: 'ask' }));
    userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.getByRole('status', { name: '' })).toHaveTextContent('true'));

    userEvent.click(screen.getByRole('button', { name: 'ask' }));
    await screen.findByRole('button', { name: 'Delete' });
    userEvent.keyboard('{esc}');
    await waitFor(() => expect(screen.getByText('false')).toBeInTheDocument());
});

it('returns what was typed, or null when dismissed', async () => {
    userEvent.click(screen.getByRole('button', { name: 'amount' }));
    const input = await screen.findByRole('textbox');
    expect(input).toHaveValue('60');
    userEvent.clear(input);
    userEvent.type(input, '25{enter}');
    await waitFor(() => expect(screen.getByText('25')).toBeInTheDocument());

    userEvent.click(screen.getByRole('button', { name: 'amount' }));
    userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByText('null')).toBeInTheDocument());
});
