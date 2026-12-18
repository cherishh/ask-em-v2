import type { Locale } from '../../i18n/locale'

type Note = { title: string; paragraphs: string[]; close: string }

// Keep this one-time letter out of the translation bundle injected into chat tabs.
export const notes = {
  en: {
    title: "A brand-new ask'em",
    paragraphs: [
      "I built ask'em because I often wanted to ask several AIs the same question and see how each one would answer.",
      'As I added features, the extension grew more complicated and harder to maintain. Even a small change to one of the AI websites could stop messages from getting through.',
      'So I rewrote the entire extension from scratch. I made it easier to choose where to send each message, improved how messages and attachments get delivered, and added the option to back up your chats to your own cloud storage.',
      'It still does the same simple thing I built it for. It just does it better now.',
      "Thanks for sticking with ask'em.",
    ],
    close: 'Close this tab',
  },
  'zh-CN': {
    title: "一个全新的 ask'em",
    paragraphs: [
      "最初做 ask'em，只是因为我经常想把同一个问题发给不同的 AI，看看它们各自会怎么回答。",
      '随着功能越来越多，旧版逐渐变得复杂，也越来越难维护。各家 AI 网站的一次小改动，都可能让同步失效。',
      '所以这次，我从头重写了整个扩展。重新设计了交互，改进了消息和附件的同步机制，也加入了可选的私人云端归档。',
      '它依然做着最初那件简单的事，只是现在做得更好了。',
      '谢谢你一直以来的使用。',
    ],
    close: '关闭此页',
  },
  'zh-TW': {
    title: "一個全新的 ask'em",
    paragraphs: [
      "當初會做 ask'em，只是因為我常想把同一個問題傳給不同的 AI，看看它們各自會怎麼回答。",
      '隨著功能越來越多，舊版用起來越來越複雜，也越來越難維護。只要其中一家 AI 的網站稍微改版，就可能讓同步功能失效。',
      '所以這次，我從頭重寫了整個擴充功能。我重新設計了操作方式，改進了訊息和附件的同步機制，也讓你可以選擇將對話封存到自己的雲端空間。',
      '它做的還是當初那件簡單的事，只是現在做得更好了。',
      '謝謝你一直以來的使用。',
    ],
    close: '關閉此分頁',
  },
  ja: {
    title: "新しくなった ask'em",
    paragraphs: [
      "同じ質問をしたら、それぞれの AI はどう答えるだろう。そう思うことがよくあって、ask'em を作りました。",
      '機能を増やすうちに、操作は複雑になり、保守にも手がかかるようになりました。AI のサイトが少し変わるだけで、同時送信ができなくなることもありました。',
      'そこで今回、拡張機能を一から書き直しました。操作の流れを見直し、メッセージや添付ファイルを同時に送る仕組みも改良しました。必要に応じて、ご自身のクラウドに会話を保存することもできます。',
      'やりたいことは今も変わりません。それが前よりもうまくできるようになりました。',
      'いつも使ってくださってありがとうございます。',
    ],
    close: 'このタブを閉じる',
  },
  ko: {
    title: "새로워진 ask'em",
    paragraphs: [
      "처음 ask'em을 만든 이유는 간단했어요. 여러 AI에게 같은 질문을 던지면 각각 어떻게 답할지 자주 궁금했거든요.",
      '기능이 하나씩 늘면서 사용법도 복잡해지고 유지보수도 점점 어려워졌어요. AI 사이트 한 곳이 조금만 바뀌어도 여러 곳에 동시에 보내는 기능이 멈추곤 했죠.',
      '그래서 이번에 확장 프로그램을 처음부터 다시 만들었어요. 사용하기 편하도록 화면과 조작 방식을 바꾸고, 메시지와 첨부 파일을 여러 곳에 보내는 방식도 개선했어요. 원하시면 개인 클라우드에 대화를 보관할 수도 있어요.',
      '처음부터 해 온 단순한 일은 그대로예요. 이제 그 일을 더 잘하게 됐어요.',
      '그동안 꾸준히 사용해 주셔서 고맙습니다.',
    ],
    close: '이 탭 닫기',
  },
  es: {
    title: "Un ask'em completamente nuevo",
    paragraphs: [
      "Creé ask'em porque a menudo quería hacerles la misma pregunta a varias IA y ver cómo respondía cada una.",
      'A medida que añadía funciones, la extensión se volvía más complicada y más difícil de mantener. Bastaba un pequeño cambio en la web de una de las IA para que el envío simultáneo dejara de funcionar.',
      'Por eso decidí reescribir toda la extensión desde cero. Rediseñé la interfaz, mejoré el envío de mensajes y archivos adjuntos a varias IA y añadí la opción de guardar tus conversaciones en tu propia nube.',
      'Sigue haciendo lo mismo que al principio, solo que ahora lo hace mejor.',
      "Gracias por seguir usando ask'em.",
    ],
    close: 'Cerrar esta pestaña',
  },
} satisfies Record<Locale, Note>
