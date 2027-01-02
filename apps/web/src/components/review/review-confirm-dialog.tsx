import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@teacher-exam/ui"
import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"

/** Confirmation dialog with an optional icon and note, shared by the Review actions. */
export function ReviewConfirmDialog(
  { action, children, danger = false, description, icon: Icon, iconClass, onClose, onConfirm, open, title }: {
    open: boolean
    title: ReactNode
    description: ReactNode
    action: string
    icon?: LucideIcon
    iconClass?: string
    danger?: boolean
    children?: ReactNode
    onConfirm: () => void
    onClose: () => void
  }
) {
  const heading = (
    <>
      <AlertDialogTitle>{title}</AlertDialogTitle>
      <AlertDialogDescription>{description}</AlertDialogDescription>
    </>
  )
  return (
    <AlertDialog open={open} onOpenChange={() => onClose()}>
      <AlertDialogContent className="max-w-md">
        <AlertDialogHeader>
          {Icon ?
            (
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 shrink-0 rounded-full bg-primary-50 border border-primary-200 flex items-center justify-center">
                  <Icon className={iconClass} size={18} />
                </div>
                <div className="space-y-1">{heading}</div>
              </div>
            ) :
            heading}
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel>Batal</AlertDialogCancel>
          <AlertDialogAction
            className={danger ? "bg-danger-solid hover:bg-danger-solid/90 text-white" : undefined}
            onClick={onConfirm}
          >
            {Icon ? <Icon className="h-4 w-4 mr-2" /> : null}
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
