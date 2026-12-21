import { type Model, paint } from "@sdk";
import { bed, chute, stepX, stepZ, type Prize } from "./game";

const wood = "#743e30";
const rose = "#d76165";
const cream = "#fff1ca";
const brass = "#eda65c";
const pine = "#21615c";
const ink = "#312436";
const sides = [-1, 1];

export function marquee() {
  return paint(960, 144, c => {
    c.fillStyle = pine;
    c.fillRect(0, 0, 960, 144);
    c.fillStyle = "#ffdf88";
    c.textAlign = "center";
    c.font = "bold 88px Georgia, serif";
    c.fillText("Plush Post", 480, 100);
    for (const x of [130, 830]) {
      c.fillStyle = "#ffe7dd";
      c.beginPath();
      c.roundRect(x - 53, 39, 106, 66, 7);
      c.fill();
      c.strokeStyle = rose;
      c.lineWidth = 5;
      c.beginPath();
      c.moveTo(x - 51, 42);
      c.lineTo(x, 80);
      c.lineTo(x + 51, 42);
      c.stroke();
      c.fillStyle = rose;
      c.beginPath();
      c.arc(x, 79, 13, 0, 2 * Math.PI);
      c.fill();
    }
  });
}

export function cabinet(m: Model) {
  m.shadow(0, 0, 2.35, 2);
  m.add("cushion", wood, [0, .45, -.06], [1.54, .9, 1.14]);
  m.add("cushion", rose, [0, .48, -.045], [1.58, .72, 1.17]);
  m.add("box", brass, [0, .135, -.055], [1.56, .04, 1.15]);
  m.add("box", wood, [0, .89, -.01], [1.61, .15, 1.27]);
  m.add("box", cream, [0, .94, -.01], [1.62, .04, 1.29]);
  // Mail slot, coin return and enamel controls.
  m.add("cushion", cream, [-.37, .45, .54], [.6, .37, .07]);
  m.add("cushion", ink, [-.37, .45, .58], [.53, .3, .04]);
  m.add("cushion", pine, [-.37, .51, .61], [.49, .14, .04], [-.23, 0, 0]);
  m.add("box", brass, [-.37, .321, .62], [.5, .03, .055]);
  m.add("cushion", wood, [.39, .45, .55], [.29, .42, .05]);
  m.add("cushion", brass, [.39, .52, .58], [.17, .18, .025]);
  m.add("box", ink, [.39, .52, .596], [.022, .125, .01]);
  m.add("glow", "#ff9166", [.39, .328, .58], [.135, .052, .02]);
  m.add("drum", ink, [-.21, .973, .56], [.092, .045, .092]);
  m.add("drum", brass, [-.21, 1.05, .56], [.023, .15, .023]);
  m.add("ball", rose, [-.21, 1.15, .56], [.072, .072, .072]);
  m.add("drum", ink, [.29, .978, .56], [.098, .04, .098]);
  m.add("drum", "#ffba50", [.29, 1.007, .56], [.08, .035, .08]);

  for (const s of sides) {
    for (const z of [-.59, .495]) {
      m.add("box", rose, [s * .749, 1.55, z], [.087, 1.2, .08]);
      m.add("glow", "#ffdc95", [s * .749, 1.55, z + .043], [.019, 1.2, .008]);
      for (const y of [1.03, 2.055]) {
        m.add("box", brass, [s * .749, y, z], [.1, .115, .095]);
      }
    }
    m.add("box", pine, [s * .769, 2.256, -.05], [.072, .29, 1.09]);
  }
  m.add("box", wood, [0, 2.12, -.05], [1.61, .09, 1.18]);
  m.add("box", brass, [0, 2.17, -.05], [1.62, .04, 1.2]);
  m.add("box", pine, [0, 2.29, -.05], [1.58, .23, 1.17]);
  m.add("cushion", rose, [0, 2.43, -.05], [1.62, .12, 1.21]);
  for (let i = -7; i <= 7; i++) {
    m.lamp([.103 * i, 2.435, .556], .024, .17);
  }
  for (const s of sides) {
    m.add("ball", cream, [.19 * s, 2.62, -.03], [.097, .1, .078]);
    m.add("ball", rose, [.19 * s, 2.62, .02], [.06, .058, .05]);
  }
  m.add("ball", cream, [0, 2.51, 0], [.246, .205, .127]);
  for (const s of sides) m.add("ball", ink, [s * .089, 2.565, .116], [.017, .023, .015]);
  m.add("ball", rose, [0, 2.52, .13], [.036, .025, .015]);
}

export function display(m: Model) {
  m.add("box", "#386568", [0, 1.54, -.61], [1.5, 1.16, .035]);
  for (let i = 0; i < 18; i++) {
    const x = .075 * i - .64;
    const y = 1.43 + .39 * ((i * 7) % 11) / 10;
    m.add("bulb", cream, [x, y, -.58], [.012, .012, .012]);
    if (i % 4 === 0) {
      m.add("glow", cream, [x, y, -.58], [.008, .073, .006]);
      m.add("glow", cream, [x, y, -.58], [.054, .008, .006]);
    }
  }
  m.add("box", "#f4b6a6", [0, bed - .04, -.04], [1.49, .08, 1.11]);
  for (const s of sides) {
    m.add("box", brass, [s * .655, 2, -.05], [.04, .035, 1.03]);
    m.add("box", pine, [s * .715, 1.025, -.04], [.045, .068, 1.1]);
  }
  for (let i = -5; i <= 5; i++) {
    m.add("ball", cream, [.131 * i, bed, -.5], [.114, .076 + .03 * Math.cos(i * 2), .095]);
  }
  const x = chute.x * stepX;
  const z = chute.z * stepZ;
  m.add("box", ink, [x, bed + .004, z], [.395, .01, .32]);
  for (const s of sides) {
    m.add("box", brass, [x + .197 * s, bed + .02, z], [.025, .05, .335]);
    m.add("box", brass, [x, bed + .02, z + .155 * s], [.396, .05, .025]);
    m.add("glow", cream, [x + s * .048, bed + .014, z], [.13, .006, .027], [0, .62 * s, 0]);
  }
}

export function plush(prize: Prize) {
  return (m: Model) => {
    const fur = { penguin: "#394864", snowman: "#fff9ee", bear: "#e79b5e", mug: "#df5360" }[prize];
    const face = prize === "penguin" ? cream : fur;
    if (prize === "mug") {
      m.add("drum", fur, [0, .122, 0], [.128, .201, .119]);
      m.add("ring", cream, [0, .22, 0], [.12, .112, .11], [Math.PI / 2, 0, 0]);
      m.add("drum", wood, [0, .221, 0], [.117, .015, .11]);
      m.add("ring", fur, [.125, .132, 0], [.061, .066, .122]);
      for (const s of sides) m.add("cushion", cream, [.046 * s, .243, .013 * s], [.076, .054, .065], [.1, .2, .3 * s]);
    } else {
      m.add("ball", fur, [0, .116, 0], [.125, .117, .109]);
      m.add("ball", fur, [0, .237, 0], [.137, .115, .118]);
      m.add("ball", cream, [0, .102, .034], [.096, .092, .086]);
      for (const s of sides) {
        m.add("ball", fur, [s * .122, .119, 0], [.047, .079, .051], [0, 0, s * .34]);
        if (prize === "bear") {
          m.add("ball", fur, [s * .103, .326, 0], [.054, .052, .052]);
          m.add("ball", "#ffc6a2", [s * .103, .326, .038], [.03, .032, .021]);
        }
        if (prize === "penguin") m.add("ball", face, [.039 * s, .228, .062], [.077, .08, .058]);
      }
      m.add("ball", prize === "snowman" ? pine : rose, [0, .171, 0], [.135, .034, .121]);
      if (prize === "snowman") {
        m.add("ball", rose, [0, .323, 0], [.117, .071, .106]);
        m.add("drum", rose, [0, .307, 0], [.134, .034, .126]);
        m.add("ball", cream, [0, .393, 0], [.033, .033, .033]);
      }
    }
    const y = prize === "mug" ? .139 : .245;
    const feet = prize === "penguin" ? brass : fur;
    for (const s of sides) {
      m.add("ball", feet, [s * .074, .039, .056], [.056, .039, .069]);
      m.add("ball", ink, [s * .054, y, .113], [.015, .019, .014]);
      m.add("ball", "#ff9e91", [s * .081, y - .029, .1], [.022, .013, .009]);
    }
    m.add("ball", prize === "bear" || prize === "mug" ? ink : "#f4862b",
      [0, y - .022, .122], [.024, .015, .022]);
  };
}
