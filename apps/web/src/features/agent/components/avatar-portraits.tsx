import type { ReactNode } from 'react';

// 插画共享 96×96 画布和视线动画，轮廓在聊天记录的 32px 头像上也要能辨认。
function Portrait({ sky, children }: { sky: string; children: ReactNode }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 96 96"
      className="m-0 size-full forced-color-adjust-none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path fill={sky} d="M0 0h96v96H0z" />
      <circle cx="63" cy="77" r="67" fill="#fff" opacity=".19" />
      <path
        fill="#fff"
        opacity=".84"
        d="m74 9 2.4 6.6L83 18l-6.6 2.4L74 27l-2.4-6.6L65 18l6.6-2.4Z"
      />
      <g className="agent-portrait-character">{children}</g>
    </svg>
  );
}

function Eyes({
  y = 52,
  spread = 14,
  color = '#1a213f',
}: {
  y?: number;
  spread?: number;
  color?: string;
}) {
  return (
    <g className="agent-portrait-eyes">
      {[-spread, spread].map((x) => (
        <g key={x} transform={`translate(${48 + x} ${y})`}>
          <ellipse rx="4.8" ry="6.6" fill={color} />
          <circle cx="-1.3" cy="-2.4" r="1.8" fill="#fff" />
        </g>
      ))}
    </g>
  );
}

function Orbit() {
  return (
    <Portrait sky="#7772f6">
      <path fill="#4338aa" d="M14 96q2-19 34-19t34 19" />
      <path stroke="#d7efff" strokeWidth="4" d="M48 29 40 14" />
      <circle cx="39" cy="14" r="7" fill="#ffda65" />
      <path stroke="#4931ad" strokeWidth="12" d="M12 48v12m72-12v12" />
      <rect x="13" y="24" width="70" height="58" rx="26" fill="#c8d9ff" />
      <rect x="13" y="24" width="70" height="52" rx="25" fill="#f7fcff" />
      <rect x="20" y="34" width="56" height="35" rx="16" fill="#132057" />
      <path d="M24 49Q27 36 47 38h12L24 56Z" fill="#334480" />
      <Eyes y={50} color="#66f5ff" />
      <path d="M44 57q4 5 8 0" fill="none" stroke="#66f5ff" strokeWidth="3" />
    </Portrait>
  );
}

function Coder() {
  return (
    <Portrait sky="#63d7c5">
      <path fill="#354275" d="M9 100q6-27 39-27t39 27" />
      <path fill="#16244d" d="M13 61V45a35 35 0 0 1 70 0v16Z" />
      <path fill="#ffc697" d="M18 53q14-2 22-22 7 12 23 13l-5-8q6 10 19 13v7q0 26-29 26T18 53Z" />
      <path stroke="#f69e76" strokeWidth="5" d="M26 64h4m36 0h4" />
      <Eyes y={56} />
      <path d="M43 69q5 4 10 0" stroke="#813f3b" strokeWidth="3" fill="none" />
      <path d="M11 53C11-7 85-7 85 53" fill="none" stroke="#445891" strokeWidth="6" />
      <path d="M12 48v15m72-15v15" stroke="#ffe17c" strokeWidth="13" />
      <path d="M30 91 12 77h72L66 91Z" fill="#879af4" transform="translate(0 8)" />
    </Portrait>
  );
}

function Scholar() {
  return (
    <Portrait sky="#ffd58b">
      <path fill="#a2503f" d="M12 25q15-1 36 7 21-8 36-7l-4 15q21 45-32 51Q-5 85 16 40Z" />
      <path fill="#ffefd4" d="M48 40C13 14-6 79 48 82 102 79 83 14 48 40" />
      <path fill="#f69b36" d="m48 71-8-11 8-4 8 4Z" />
      <g stroke="#552d45" fill="none" strokeWidth="3">
        <circle cx="31" cy="51" r="14" />
        <circle cx="65" cy="51" r="14" />
        <path d="M45 51h6" />
      </g>
      <Eyes y={51} spread={17} />
      <path d="M12 76q25-5 36 5 11-10 36-5v25H12Z" fill="#fff" />
      <path d="M10 80q26-4 38 6 12-10 38-6v20H10Z" fill="#21868c" />
      <path d="M48 86v10" stroke="#135867" strokeWidth="4" />
    </Portrait>
  );
}

function Sunbeam() {
  return (
    <Portrait sky="#ff97aa">
      <path
        fill="#ec563c"
        d="m48 6 11 14 14-7 1 18 17 2-9 16 14 12-18 6 3 19-18-5-9 15-13-11-15 9-3-18-17 1 6-17L1 49l14-9-6-17 19 3 3-17 12 9Z"
      />
      <circle cx="48" cy="52" r="32" fill="#ffaf28" />
      <circle cx="48" cy="49" r="30" fill="#ffe26e" />
      <path stroke="#ff904a" strokeWidth="7" d="M24 58h6m36 0h6" />
      <Eyes y={48} color="#642d3d" />
      <path fill="#642d3d" d="M38 59q10 3 20 0-9 22-20 0" />
      <path fill="#fb7572" d="M43 66q5-5 10 0-5 7-10 0" />
    </Portrait>
  );
}

function Fox() {
  return (
    <Portrait sky="#82cff9">
      <path fill="#da5338" d="M16 98q9-28 32-28t32 28" />
      <path
        fill="#ff862f"
        d="M13 47Q6 18 11 11q11 0 25 15 12-3 24 0Q74 11 85 11q5 7-2 36l9 13q-44 51-88 0Z"
      />
      <path fill="#813439" d="m16 20 14 11-12 9Zm64 0L66 31l12 9Z" />
      <path fill="#fff5dc" d="M5 56q28 1 43 10 15-9 43-10L80 71 48 87 16 71Z" />
      <Eyes spread={16} />
      <path fill="#452535" d="M41 64q7-4 14 0-7 14-14 0" />
      <path fill="#075375" d="M24 85q26 5 49-2l3 13H20Z" />
    </Portrait>
  );
}

function Panda() {
  return (
    <Portrait sky="#a2dc94">
      <path stroke="#1f2a40" strokeWidth="28" d="M19 29h1m56 0h1" />
      <ellipse cx="48" cy="96" rx="38" ry="20" fill="#1f2a40" />
      <path fill="#fffbee" d="M48 20C5 20-13 87 48 85c61 2 43-65 0-65Z" />
      <path stroke="#1f2a40" strokeWidth="20" d="m34 48-6 8m34-8 6 8" />
      <Eyes spread={17} color="#1f2a40" />
      <path stroke="#fcb0a8" strokeWidth="6" d="M22 67h5m42 0h5" />
      <path fill="#1f2a40" d="M41 60q7-4 14 0-7 13-14 0" />
      <path d="M43 69q5 5 10 0" stroke="#1f2a40" strokeWidth="3" fill="none" />
      <path fill="#237969" d="M45 20Q23 21 24 6q13-1 21 14M45 20Q43 4 60 6q1 10-15 14" />
    </Portrait>
  );
}

function Whale() {
  return (
    <Portrait sky="#89e5ec">
      <path d="M45 31Q26 20 38 15q8-1 7 16M49 29Q47 2 60 8q8 7-11 21" fill="#fff" />
      <path
        fill="#3561ce"
        d="M12 58Q14 28 48 28t36 30q16 5 11 23L76 74q-28 25-56 0L1 81Q-4 63 12 58"
      />
      <ellipse cx="48" cy="55" rx="36" ry="27" fill="#508bf6" />
      <path fill="#e0fcff" d="M17 69q31-11 62 0-7 18-31 18T17 69" />
      <path fill="none" stroke="#9cd7e6" strokeWidth="3" d="M37 72v7m11-8v10m11-9v7" />
      <path stroke="#ffbac9" strokeWidth="5" d="M21 61h6m42 0h6" />
      <Eyes spread={17} />
      <path d="M43 57q5 5 10 0" stroke="#1a213f" strokeWidth="3" fill="none" />
    </Portrait>
  );
}

function Cat() {
  return (
    <Portrait sky="#e1b3ff">
      <path
        fill="#342848"
        d="M20 100 26 77Q5 67 15 46q-4-24 2-31 7-1 21 14h20q14-15 21-14 6 7 2 31 10 21-11 31l6 23Z"
      />
      <path fill="#e188b5" d="m21 24 10 10-10 4Zm54 0L65 34l10 4Z" />
      <path stroke="#ffe076" strokeWidth="20" d="M31 52h1m32 0h1" />
      <Eyes spread={16} />
      <path stroke="#cbc3e3" strokeWidth="2.6" d="m20 61-14-3m14 8L7 70m69-9 14-3m-14 8 13 4" />
      <path d="M42 66q3 4 6-1 3 5 6 1" stroke="#fff" strokeWidth="2.6" fill="none" />
      <path fill="#ff97b7" d="M43 60h10l-5 6Z" />
      <path d="M27 81q21 6 42 0" stroke="#ef5c79" strokeWidth="6" fill="none" />
      <circle cx="48" cy="88" r="6" fill="#ffe076" />
    </Portrait>
  );
}

function Rabbit() {
  return (
    <Portrait sky="#fc8eb3">
      <path fill="#f55e82" d="M15 99q6-22 33-22t33 22" />
      <path fill="#fff9f4" d="M23 42C1 2 33-8 42 34h12C63-8 95 2 73 42Z" />
      <path fill="#ffa0ac" d="M28 38C12 10 28 6 36 35Zm40 0C84 10 68 6 60 35Z" />
      <path fill="#fff9f4" d="M48 29C9 29-9 85 48 85s39-56 0-56" />
      <path stroke="#fda0a9" strokeWidth="6" d="M23 65h5m40 0h5" />
      <Eyes y={55} spread={16} color="#592d43" />
      <path d="M41 68q4 5 7-2 3 7 7 2" fill="none" stroke="#592d43" strokeWidth="3" />
      <path fill="#e96580" d="M42 62q6-4 12 0l-6 6Z" />
    </Portrait>
  );
}

function Penguin() {
  return (
    <Portrait sky="#77c8ff">
      <path fill="#142957" d="M13 96V51C13 0 83 0 83 51v45" />
      <path fill="#f6fbff" d="M48 40C15 11 8 77 32 81L25 97h46l-7-16C88 77 81 11 48 40" />
      <Eyes y={51} spread={16} />
      <path stroke="#ffb1ae" strokeWidth="5" d="M25 62h5m36 0h5" />
      <path fill="#eb6c24" d="m38 62 10 10 10-10Z" />
      <path fill="#ffbb39" d="M37 62q11-15 22 0-11 5-22 0" />
      <path fill="#c42f54" d="M55 80h14l7 22H55Z" />
      <path d="M19 77q29 10 58 0" fill="none" stroke="#fa5260" strokeWidth="12" />
      <path stroke="#ffdbad" strokeWidth="5" d="m32 79-2 6m13-4-1 6m12-6 1 6m9-8 2 6" />
    </Portrait>
  );
}

function Frog() {
  return (
    <Portrait sky="#ffe18d">
      <path fill="#128762" d="M15 97q1-20 33-20t33 20" />
      <path stroke="#36b777" strokeWidth="34" d="M26 37h1m42 0h1" />
      <ellipse cx="48" cy="59" rx="41" ry="25" fill="#36b777" />
      <path fill="#e4fca8" d="M10 67q38-13 76 0-7 19-38 19T10 67" />
      <path stroke="#fff" strokeWidth="22" d="M26 37h1m42 0h1" />
      <Eyes y={37} spread={21} />
      <path stroke="#ffab8e" strokeWidth="6" d="M19 57h6m46 0h6" />
      <path d="M31 61q17 19 34 0" fill="none" stroke="#154443" strokeWidth="3.5" />
      <path fill="#ff9f25" d="m34 20-3-12 10 5 7-11 7 11 10-5-3 12Z" />
    </Portrait>
  );
}

function Dog() {
  return (
    <Portrait sky="#75dbdb">
      <path fill="#c16439" d="M16 96q7-21 32-21t32 21" />
      <path fill="#ffe4af" d="M48 18C7 18-4 85 48 85s41-67 0-67" />
      <path fill="#c17040" d="M38 21q9 29-6 39-14 6-19-11 5-23 25-28" />
      <path
        fill="#893e2c"
        d="M32 18C12 12-6 62 11 64q10 0 21-46m32 0c20-6 38 44 21 46Q75 64 64 18"
      />
      <Eyes y={49} spread={16} color="#3a2332" />
      <path d="M42 68q-1 15 6 15t6-15" fill="#f76379" />
      <path d="M36 67q6 7 12-2 6 9 12 2" fill="none" stroke="#3a2332" strokeWidth="3" />
      <path fill="#3a2332" d="M39 59q1-6 9-6t9 6q-9 16-18 0" />
      <path stroke="#1b7590" strokeWidth="7" d="M26 86h44" />
      <circle cx="48" cy="91" r="6" fill="#ffca46" />
    </Portrait>
  );
}

function Bear() {
  return (
    <Portrait sky="#fcb76c">
      <path stroke="#98442f" strokeWidth="27" d="M21 28h1m52 0h1" />
      <path stroke="#ffaf8a" strokeWidth="15" d="M21 28h1m52 0h1" />
      <path fill="#af5738" d="M48 19C4 19-7 85 48 85s44-66 0-66" />
      <ellipse cx="48" cy="65" rx="18" ry="15" fill="#ffe1ad" />
      <Eyes y={49} spread={16} color="#391d31" />
      <path fill="#391d31" d="M39 59q9-7 18 0-9 15-18 0" />
      <path d="M48 65v4m-5 1q5 5 10 0" stroke="#391d31" strokeWidth="3" fill="none" />
      <path fill="#323c76" d="M8 101q6-15 23-18l17 5 17-5q17 3 23 18" />
      <path fill="#fff5d7" d="m30 81 18 5-12 9Zm36 0-18 5 12 9Z" />
    </Portrait>
  );
}

function Koala() {
  return (
    <Portrait sky="#77dbad">
      <path stroke="#6875a2" strokeWidth="33" d="M18 39h1m58 0h1" />
      <path stroke="#ffbfcb" strokeWidth="20" d="M18 39h1m58 0h1" />
      <path fill="#6473a2" d="M19 99q6-24 29-24t29 24" />
      <path fill="#a7b2d9" d="M48 20q-4-6-12-5l3 6C12 27-4 84 48 84s36-57 9-63l3-6q-8-1-12 5" />
      <path fill="#fff6ee" d="M24 77q24-24 48 0-24 15-48 0" />
      <path d="M43 73q5 4 10 0" fill="none" stroke="#3e3856" strokeWidth="3" />
      <Eyes y={51} spread={17} />
      <path fill="#292843" d="M48 45c-10 0-16 23 0 23s10-23 0-23" />
      <ellipse cx="45" cy="52" rx="2.3" ry="3.3" fill="#737caf" />
      <path fill="#168568" d="M51 73Q68 54 80 66 69 82 51 73" />
    </Portrait>
  );
}

function Tiger() {
  return (
    <Portrait sky="#a992fc">
      <path stroke="#55263a" strokeWidth="26" d="M20 28h1m54 0h1" />
      <path stroke="#ffb880" strokeWidth="14" d="M20 28h1m54 0h1" />
      <path fill="#ed6f30" d="M16 99q7-25 32-25t32 25" />
      <path fill="#ff9c30" d="M48 17C3 17-8 86 48 86s45-69 0-69" />
      <path
        fill="#502337"
        d="m41 18 7 22 7-22q-7-2-14 0M26 24l10 9-3-13Zm44 0-10 9 3-13ZM12 45l12 6-14 1Zm-2 13 13 2-11 5Zm74-13-12 6 14 1Zm2 13-13 2 11 5Z"
      />
      <path fill="#fff7db" d="M18 67q18 0 30-13 12 13 30 13-3 19-30 19T18 67" />
      <Eyes y={50} spread={15} color="#502337" />
      <path d="M37 70q6 7 11-3 5 10 11 3" stroke="#502337" strokeWidth="3" fill="none" />
      <path fill="#502337" d="M39 60q9-5 18 0-9 16-18 0" />
    </Portrait>
  );
}

function Chick() {
  return (
    <Portrait sky="#fd9a89">
      <path fill="#ffe353" d="M42 26Q39 18 28 14q9-5 17 2Q38 1 52 8q10 6 0 18" />
      <path fill="#ffae2f" d="M15 65Q-1 64 4 85l20-5m57-15q16-1 11 20l-20-5" />
      <path fill="#ffe353" d="M48 23C8 23-7 92 48 92s40-69 0-69" />
      <Eyes y={51} spread={17} color="#52283a" />
      <path stroke="#ffa469" strokeWidth="7" d="M22 63h5m42 0h5" />
      <path fill="#e56128" d="M37 62q11-19 22 0-11 22-22 0" />
      <path fill="#ff9637" d="M36 62q12-20 24 0-12 6-24 0" />
      <path fill="#fff9eb" d="m11 74 15 8 8-9 13 10 12-11 10 10 16-9-8 24H19Z" />
    </Portrait>
  );
}

export const botAvatars = {
  BOT: { portrait: Orbit, label: '小机器人' },
  CODE: { portrait: Coder, label: '程序员' },
  BOOK: { portrait: Scholar, label: '猫头鹰' },
  ACTIVITY: { portrait: Sunbeam, label: '小太阳' },
  FOX: { portrait: Fox, label: '小狐狸' },
  PANDA: { portrait: Panda, label: '熊猫' },
  WHALE: { portrait: Whale, label: '小鲸鱼' },
  CAT: { portrait: Cat, label: '黑猫' },
  RABBIT: { portrait: Rabbit, label: '小白兔' },
  PENGUIN: { portrait: Penguin, label: '小企鹅' },
  FROG: { portrait: Frog, label: '青蛙' },
  DOG: { portrait: Dog, label: '小狗' },
  BEAR: { portrait: Bear, label: '棕熊' },
  KOALA: { portrait: Koala, label: '考拉' },
  TIGER: { portrait: Tiger, label: '小老虎' },
  CHICK: { portrait: Chick, label: '小黄鸡' },
} as const;
