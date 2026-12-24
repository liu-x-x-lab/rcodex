import * as React from "react"
import { createPortal } from "react-dom"
import type { BotGroupMember } from "@/lib/gateway-api"
import { buildBotGroupMentionMatcher, findMentionMatchesInText, isAllMentionToken,
  mentionDeletion, normalizeMentionDraft, shouldQueryMention, plainMentionPaste, serializeMentionParts } from "@/lib/botgroup-mention-matcher"
import { BotGroupMemberMentionPill, resolveGroupMemberByToken } from "./botgroup-mention-ui"

export interface MentionEditor {
  value: string
  selectionStart: number
  selectionEnd: number
  focus: (options?: FocusOptions) => void
  setSelectionRange: (start: number, end: number) => void
  serialize: () => { content: string; handles: string[] }
}

type Props = {
  members: BotGroupMember[]
  value: string
  querying: boolean
  placeholder: string
  className: string
  onChange: (text: string, caret: number, query: boolean) => void
  onDismiss: () => void
  onPaste: React.ClipboardEventHandler<HTMLDivElement>
  onKeyDown: React.KeyboardEventHandler<HTMLDivElement>
}

type Atom = { node: HTMLSpanElement; member?: BotGroupMember; start: number; end: number }
const raw = (node: Node) => (node as HTMLElement).dataset?.mentionRaw ?? node.textContent ?? ""

// 所有位置均以草稿 UTF-16 下标计算，忽略头像、昵称截断及辅助文字。
function read(root: HTMLElement) {
  return normalizeMentionDraft(Array.from(root.childNodes, raw).join(""))
}
function offsets(root: HTMLElement, fallback: number[]) {
  const selection = window.getSelection()
  if (!selection?.rangeCount) return fallback
  const range = selection.getRangeAt(0)
  if (!root.contains(range.commonAncestorContainer)) return fallback
  function offset(node: Node, index: number) {
    let count = 0
    for (const [i, child] of Array.from(root.childNodes).entries()) {
      if (node === root && index === i) break
      if (node === child && child.nodeType === Node.TEXT_NODE) return count + index
      count += raw(child).length
      if (child.contains(node)) break
    }
    return count
  }
  return [offset(range.startContainer, range.startOffset), offset(range.endContainer, range.endOffset)]
}

function restore(root: HTMLElement, start: number, end: number) {
  const range = document.createRange()
  function point(pos: number): [Node, number] {
    for (const [i, child] of Array.from(root.childNodes).entries()) {
      const length = raw(child).length
      if (pos <= length) return child.nodeType === Node.TEXT_NODE
        ? [child, pos] : [root, i + Number(pos > 0)]
      pos -= length
    }
    return [root, root.childNodes.length]
  }
  range.setStart(...point(start))
  range.setEnd(...point(end))
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

export const BotGroupMentionComposerInput = React.forwardRef<MentionEditor, Props>(
  function BotGroupMentionComposerInput(props, ref) {
    const root = React.useRef<HTMLDivElement>(null)
    const composing = React.useRef(false)
    const saved = React.useRef([normalizeMentionDraft(props.value).length, normalizeMentionDraft(props.value).length])
    const desired = React.useRef<number | null>(null)
    const atomsRef = React.useRef<Atom[]>([])
    const [atoms, setAtoms] = React.useState<Atom[]>([])
    const matcher = React.useMemo(() => buildBotGroupMentionMatcher(props.members), [props.members])
    const selection = () => offsets(root.current!, saved.current)
    React.useImperativeHandle(ref, () => ({
      get value() { return read(root.current!) },
      get selectionStart() { return selection()[0] },
      get selectionEnd() { return selection()[1] },
      focus: options => root.current?.focus(options),
      setSelectionRange: (a, b) => restore(root.current!, a, b),
      serialize: () => {
        return serializeMentionParts(Array.from(root.current!.childNodes, node => {
          const data = (node as HTMLElement).dataset
          return data?.mentionHandle && data.mentionLabel
            ? { handle: data.mentionHandle, label: data.mentionLabel } : raw(node)
        }))
      },
    }))

    // 普通输入保留原生文本节点和组合区。仅外部回填或标签结构变化时重建。
    React.useLayoutEffect(() => {
      const el = root.current
      if (!el || composing.current) return
      const normalizedValue = normalizeMentionDraft(props.value)
      const currentAtoms = atomsRef.current
      const spans = findMentionMatchesInText(normalizedValue, matcher).flatMap(match => {
        const all = isAllMentionToken(match.token)
        const member = all ? undefined : resolveGroupMemberByToken(match.token, props.members)
        if (!all && (!member || member.available === false)) return []
        return [{ ...match, member, all }]
      })
      const caret = desired.current
      desired.current = null
      const current = selection()
      const trailingLine = normalizedValue.endsWith("\n")
      const same = read(el) === normalizedValue && !el.querySelector(":scope > br:not([data-tail]), :scope > div") &&
        !!el.querySelector(":scope > br[data-tail]") === trailingLine &&
        spans.length === currentAtoms.length && spans.every((span, i) => {
          const atom = currentAtoms[i]
          return atom.node.parentNode === el && atom.start === span.start && atom.end === span.end &&
            atom.node.dataset.mentionRaw === "@" + span.token && atom.member === span.member
        })
      if (!same) {
        const fragment = document.createDocumentFragment()
        let at = 0
        // 空标签集合复用原引用，避免无意义的 setState 触发自身再次运行。
        const next = spans.length === 0 && currentAtoms.length === 0 ? currentAtoms : spans.map(({ start, end, member, all }) => {
          if (start > at) fragment.append(normalizedValue.slice(at, start))
          const node = document.createElement("span")
          node.contentEditable = "false"
          node.dataset.mentionRaw = normalizedValue.slice(start, end)
          node.dataset.mentionHandle = member?.handle?.trim() || member?.botId || "all"
          node.dataset.mentionLabel = member?.name ?? "全体成员"
          node.dataset.mentionAll = String(all)
          fragment.append(node)
          at = end
          return { start, end, member, node }
        })
        if (at < normalizedValue.length) fragment.append(normalizedValue.slice(at))
        // 空末行需要可落光标的占位，br 不参与草稿序列化。
        if (trailingLine) {
          const tail = document.createElement("br")
          tail.dataset.tail = ""
          fragment.append(tail)
        }
        el.replaceChildren(fragment)
        if (next !== currentAtoms) {
          atomsRef.current = next
          setAtoms(next)
        }
      }
      if (document.activeElement === el && (!same || caret !== null)) {
        restore(el, caret ?? current[0], caret ?? current[1])
      }
    }, [props.value, matcher, props.members, props.querying])

    function replace(text: string, caret: number) {
      desired.current = caret
      const normalizedText = normalizeMentionDraft(text)
      props.onChange(normalizedText, caret, false)
      if (normalizedText === normalizeMentionDraft(props.value)) {
        desired.current = null
        restore(root.current!, caret, caret)
      }
    }
    function insert(text: string) {
      const [start, end] = selection()
      const currentValue = normalizeMentionDraft(props.value)
      replace(currentValue.slice(0, start) + text + currentValue.slice(end), start + text.length)
    }
    function input(type: string) {
      if (composing.current) return
      const text = read(root.current!)
      const previous = normalizeMentionDraft(props.value)
      const caret = selection()[0]
      props.onChange(text, caret, shouldQueryMention(previous, text, caret, props.querying, type, composing.current))
    }
    function remove(backward: boolean) {
      const [a, b] = selection()
      const result = mentionDeletion(normalizeMentionDraft(props.value), a, b, backward, atomsRef.current)
      if (result) replace(result.text, result.caret)
      return !!result
    }
    // 软键盘可能只发 beforeinput，没有对应的物理按键。
    React.useLayoutEffect(() => {
      const el = root.current!
      function beforeInput(e: InputEvent) {
        if (!e.cancelable || composing.current || e.isComposing) return
        if (e.inputType === "deleteContentBackward" || e.inputType === "deleteContentForward") {
          if (remove(e.inputType === "deleteContentBackward")) e.preventDefault()
        } else if (e.inputType === "insertParagraph" || e.inputType === "insertLineBreak") {
          e.preventDefault()
          insert("\n")
        } else if (e.inputType.startsWith("format")) e.preventDefault()
      }
      el.addEventListener("beforeinput", beforeInput)
      return () => el.removeEventListener("beforeinput", beforeInput)
    })

    return <>
      <div ref={root} contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true"
        aria-label={props.placeholder} data-placeholder={props.placeholder} data-slot="input-group-control"
        className={props.className + " overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere] outline-none empty:before:pointer-events-none empty:before:text-muted-foreground empty:before:content-[attr(data-placeholder)]"}
        onBlur={() => { saved.current = selection() }}
        onClick={props.onDismiss}
        onCut={e => {
          const [a, b] = selection()
          e.preventDefault()
          if (a === b || composing.current) return
          e.clipboardData.setData("text/plain", props.value.slice(a, b))
          remove(true)
        }}
        onCompositionStart={() => { composing.current = true }}
        onCompositionEnd={() => { composing.current = false; input("insertCompositionText") }}
        onInput={e => input((e.nativeEvent as InputEvent).inputType || "")}
        onCopy={e => {
          const [a, b] = selection()
          e.preventDefault()
          e.clipboardData.setData("text/plain", props.value.slice(a, b))
        }}
        onPaste={e => {
          props.onPaste(e)
          if (e.defaultPrevented) return
          e.preventDefault()
          const text = plainMentionPaste(e.clipboardData)
          if (text && !composing.current) insert(text)
        }}
        onDrop={e => {
          e.preventDefault()
          if (Array.from(e.dataTransfer.types).includes("Files")) return
          const text = normalizeMentionDraft(e.dataTransfer.getData("text/plain"))
          if (text && !composing.current) insert(text)
        }}
        onKeyDown={e => {
          if (composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === "Backspace" || e.key === "Delete") {
            props.onDismiss()
            if (remove(e.key === "Backspace")) e.preventDefault()
            return
          }
          if (e.key === "Enter" && e.shiftKey) {
            e.preventDefault()
            insert("\n")
            return
          }
          props.onKeyDown(e)
          if (!e.defaultPrevented && /^(Arrow|Home|End)/.test(e.key)) props.onDismiss()
        }}
      />
      {atoms.map(({ node, member }, i) => createPortal(
        <BotGroupMemberMentionPill member={member} isAll={!member}
          className="max-w-full [&>span:last-child]:truncate" />, node, String(i)
      ))}
    </>
  }
)
