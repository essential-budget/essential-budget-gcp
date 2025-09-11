import { useEffect, useState } from 'react';
import { Observable } from 'rxjs';

/**
 * React hook to subscribe to an RxJS Observable
 * @param observable$ - The observable to subscribe to
 * @param initialValue - Optional initial value
 * @returns The current value from the observable
 */
export function useObservable<T>(
  observable$: Observable<T> | undefined,
  initialValue?: T
): T | undefined {
  const [value, setValue] = useState<T | undefined>(initialValue);

  useEffect(() => {
    if (!observable$) return;

    const subscription = observable$.subscribe((newValue) => {
      setValue(newValue);
    });

    return () => subscription.unsubscribe();
  }, [observable$]);

  return value;
}