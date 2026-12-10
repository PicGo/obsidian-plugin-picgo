---
title: Kitchen sink
secret: PRIVATE-PROPERTY-VALUE
tags: [private-tag, another]
lang: zh
template: reading
font: mono
outline: false
---

# Kitchen sink

## Comments

Visible text %%INLINE-COMMENT-SECRET%% after the comment.

%%
BLOCK-COMMENT-SECRET first paragraph

BLOCK-COMMENT-SECRET second paragraph after a blank line
%%

<!-- HTML-COMMENT-SECRET -->

<!--
HTML-COMMENT-SECRET multi-line
-->

## Highlight, math and block ids

This is ==highlighted text== in a sentence. ==Another one==.

Inline math $a^2 + b^2 = c^2$ in a line.

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$

A paragraph with a block id ^block-id-1

## Code

```mermaid
graph TD
  A --> B
```

```dataview
TABLE file.name FROM "notes"
```

```js
// CODE-KEEP %%not a comment%% and ![[img.png]] and ==not highlight==
const x = "[[Published note]]";
```

Inline code `%%CODE-KEEP-INLINE%%` and `![[img.png]]` stays.

## Images

![[img.png]]

![[img.png|300]]

Again the same file: ![[img.png]]

![[dir1/x.png]] and ![[dir2/x.png]]

### Awkward file names

![[with space.png]]

![[hash#name.png]]

![[what?.png]]

![[colon:name.png]]

![[100%.png]]

![[paren (1).png]]

![[中文图片.png]]

![[emoji 😀.png]]

![[all in: one #? 100% (y) 中文 😀.png]]

![[%E4%B8%AD.png]]

Markdown image form, the only way to reach names with brackets:

![bracket](<bracket[1].png>)

![](<all in: one #? 100% [x] (y) 中文 😀.png>)

![alt text](pics/relative.png)

![](<a b.png>)

![percent encoded](with%20space.png)

![sized|200](img.png)

![[img.png|alt text]]

\![[img.png]] escaped, stays text.

![external](https://example.com/pic.png)

![[missing-file.png]]

![missing alt](nowhere/missing.png)

### Legal Markdown image forms

![a [b]](img.png)

![图][pic]

![pic][]

![pic]

[pic]: img.png

\\![escaped backslash](dir1/x.png)

![percent hash](./pics/shot%231.png)

![percent question](pics/what%3F.png)

![percent colon](pics/colon%3Aname.png)

| Image | Text |
| - | - |
| ![[img.png\|300]] | cell |

[web](https://example.com/==token==)

## Audio, video, other files

![[v.mp4]]

Inline video ![[v.mp4]] inside a sentence.

![[a.mp3]]

Inline audio ![[a.mp3]] inside a sentence.

![[doc.pdf]]

![[某笔记]]

![[某笔记#heading]]

- ![[v.mp4]]
- Item with audio ![[a.mp3]] inside

| Media | Note |
| - | - |
| ![[v.mp4]] | ![[a.mp3]] |

## Links

- Published: [[已发布笔记]]
- Alias, unpublished: [[未发布|别名]]
- Heading: [[n#标题]]
- Own heading: [[#Links]] and [[#Links|alias]]
- Block: [[已发布笔记#^abc|block link]]
- Markdown note link: [x](Note.md)
- Markdown note link, encoded: [y](My%20Note.md#part)
- Mail: [m](mailto:someone@example.com)
- Obsidian: [o](obsidian://open?vault=v&file=f)
- Anchor: [a](#anchor)
- Web: [w](https://example.com/path?q=1)
- Web http: [h](http://example.com)
- File: [f](folder/file.pdf)

| Page | Text |
| - | - |
| [[已发布笔记\|Alias]] | [[未发布\|Other]] |

## Callouts

> [!note]
> Plain note without a title.

> [!tip] A tip with a title
> Body with a [[已发布笔记]] link and ![[img.png]].

> [!warning]- Folded warning
> Hidden by default.
>
> Second paragraph.

> [!faq]+ Open foldable
> Open by default.

> [!example] Outer
> Outer body.
>
> > [!quote] Inner
> > Inner body.

> [!unknown-type] Something custom
> Falls back to a note.

> [!INFO] Upper case type
> Body.

> [!video] Media in a callout
> ![[v.mp4]]
>
> Text with audio ![[a.mp3]] inside.

> An ordinary quote, not a callout.
