import { WifiOffIcon } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"

export function ListLoadError({ message, cached, loading, retry }: {
  message: string
  cached: boolean
  loading: boolean
  retry: () => void
}) {
  if (!message) return null
  return cached ? (
    <Alert variant="warning" className="mb-2">
      <AlertDescription>
        {message}
        <Button size="xs" variant="secondary" disabled={loading} onClick={retry}>重试</Button>
      </AlertDescription>
    </Alert>
  ) : (
    <Empty className="border-0 py-10" role="alert">
      <EmptyHeader>
        <EmptyMedia variant="icon"><WifiOffIcon /></EmptyMedia>
        <EmptyTitle className="text-sm">{message}</EmptyTitle>
      </EmptyHeader>
      <Button size="sm" disabled={loading} onClick={retry}>重新加载</Button>
    </Empty>
  )
}
