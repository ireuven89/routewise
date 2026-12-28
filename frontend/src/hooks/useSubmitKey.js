import { useCallback, useRef } from 'react';
import { newIdempotencyKey } from '../utils/money';

// Returns submitKey(payload): the same key while the form's content is the same, so sending it
// again after a lost reply doesn't create a second record. Changed content gets a new key.
const useSubmitKey = () => {
    const last = useRef({});
    return useCallback((payload) => {
        const content = JSON.stringify(payload);
        if (last.current.content !== content) last.current = { content, key: newIdempotencyKey() };
        return last.current.key;
    }, []);
};

export default useSubmitKey;
