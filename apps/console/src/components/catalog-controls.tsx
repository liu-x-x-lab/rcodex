import * as React from "react"
import { SearchIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

export const catalogHeader = "flex min-h-[52px] shrink-0 flex-wrap items-center gap-2.5 border-b border-border/60 px-4 py-2 md:px-6"
export const catalogBody = "mx-auto w-full max-w-7xl px-4 py-3.5 sm:px-5"
export const catalogGrid = "grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3"

export function useCatalogQuery(value: string) {
  const [query, setQuery] = React.useState(value)
  React.useEffect(() => {
    const timer = window.setTimeout(() => setQuery(value), 250)
    return () => window.clearTimeout(timer)
  }, [value])
  return value ? query : ""
}

export function CatalogSearch({ value, onChange, placeholder }: {
  value: string
  onChange: (value: string) => void
  placeholder: string
}) {
  const input = React.useRef<HTMLInputElement>(null)
  return <div className="relative w-52 max-w-full sm:w-60">
    <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
    <Input ref={input} value={value} onChange={e => onChange(e.target.value)}
      placeholder={placeholder} aria-label={placeholder} className="h-8 px-8 text-xs" />
    {value && <Button type="button" size="icon-xs" variant="ghost" aria-label="清空搜索"
      className="absolute top-1/2 right-1 -translate-y-1/2"
      onClick={() => { onChange(""); input.current?.focus() }}><XIcon /></Button>}
  </div>
}
