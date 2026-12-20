/**
 * Minimal React 19 & JSX declarations for typechecking the knowledge client
 * bundle without adding `react` / `@types/react` to the root workspace.
 */

declare namespace React {
  type Key = string | number
  type ReactNode = ReactElement | string | number | boolean | null | undefined | Iterable<ReactNode>
  interface ReactElement<P = unknown> {
    type: unknown
    props: P
    key: string | null
  }
  interface RefObject<T> {
    current: T | null
  }
  interface ChangeEvent<T = Element> {
    target: T
    currentTarget: T
  }
  interface FormEvent<T = Element> {
    preventDefault(): void
    currentTarget: T
  }
  interface MouseEvent<T = Element> {
    preventDefault(): void
    stopPropagation(): void
    currentTarget: T
  }
  interface HTMLAttributes<T> {
    key?: React.Key
    className?: string
    id?: string
    title?: string
    role?: string
    hidden?: boolean
    tabIndex?: number
    style?: Record<string, string | number | undefined>
    children?: ReactNode
    onClick?: (event: MouseEvent<T>) => void
    'aria-label'?: string
    'aria-hidden'?: boolean | 'true' | 'false'
    'aria-expanded'?: boolean | 'true' | 'false'
    'aria-checked'?: boolean | 'true' | 'false'
  }
  interface ButtonHTMLAttributes<T> extends HTMLAttributes<T> {
    type?: 'button' | 'submit' | 'reset'
    disabled?: boolean
  }
  interface InputHTMLAttributes<T> extends HTMLAttributes<T> {
    type?: string
    value?: string
    placeholder?: string
    disabled?: boolean
    checked?: boolean
    multiple?: boolean
    onChange?: (event: ChangeEvent<T>) => void
  }
  interface TextareaHTMLAttributes<T> extends HTMLAttributes<T> {
    value?: string
    placeholder?: string
    rows?: number
    onChange?: (event: ChangeEvent<T>) => void
  }
  interface SelectHTMLAttributes<T> extends HTMLAttributes<T> {
    value?: string
    onChange?: (event: ChangeEvent<T>) => void
  }
  interface OptionHTMLAttributes<T> extends HTMLAttributes<T> {
    value?: string
    disabled?: boolean
  }
}

declare namespace JSX {
  type Element = React.ReactElement
  interface IntrinsicAttributes {
    key?: React.Key
  }
  interface IntrinsicElements {
    div: React.HTMLAttributes<HTMLDivElement> & { ref?: React.RefObject<HTMLDivElement | null> }
    span: React.HTMLAttributes<HTMLSpanElement>
    p: React.HTMLAttributes<HTMLParagraphElement>
    h3: React.HTMLAttributes<HTMLHeadingElement>
    h4: React.HTMLAttributes<HTMLHeadingElement>
    label: React.HTMLAttributes<HTMLLabelElement>
    form: React.HTMLAttributes<HTMLFormElement> & { onSubmit?: (event: React.FormEvent<HTMLFormElement>) => void }
    button: React.ButtonHTMLAttributes<HTMLButtonElement>
    input: React.InputHTMLAttributes<HTMLInputElement> & { ref?: React.RefObject<HTMLInputElement | null> }
    textarea: React.TextareaHTMLAttributes<HTMLTextAreaElement>
    select: React.SelectHTMLAttributes<HTMLSelectElement>
    option: React.OptionHTMLAttributes<HTMLOptionElement>
  }
}

declare module 'react' {
  export function useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void]
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void
  export function useMemo<T>(factory: () => T, deps: readonly unknown[]): T
  export function useRef<T>(initial: T): React.RefObject<T>
  export function useSyncExternalStore<T>(
    subscribe: (onStoreChange: () => void) => () => void,
    getSnapshot: () => T,
  ): T
}

declare module 'react-dom' {
  export function createPortal(children: React.ReactNode, container: Element): React.ReactElement
}

declare module 'react/jsx-runtime' {
  export const jsx: (...args: unknown[]) => JSX.Element
  export const jsxs: (...args: unknown[]) => JSX.Element
  export const Fragment: unknown
}
