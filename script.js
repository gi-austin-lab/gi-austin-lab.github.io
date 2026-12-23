
(() => {
  const canvas = document.getElementById("network");

  // The network animation only runs on pages that contain the canvas.
  if (!canvas) return;

  const context = canvas.getContext("2d");
  let nodes = [];
  let positions = [];
  let shape = [];
  let outlinePath = null;
  let bounds = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  let width = 0;
  let height = 0;
  let animationFrame = null;
  let time = 0;

  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

  // "contain" keeps the blob's proportions; "stretch" fills the whole canvas.
  const FIT = "contain";
  const WOBBLE = 30;        // how far nodes drift from their home position
  const EDGE_MARGIN = 0;    // minimum gap between a node and the border

  // Border styling.
  const OUTLINE_COLOR = "rgba(100, 180, 205, 0.45)";
  const OUTLINE_WIDTH = 1.5;

  // Outline of the shape, traced in the source image's pixel coordinates.
  const SHAPE_SIZE = { width: 1366, height: 1050 };
  const SHAPE_POINTS = [
    [98, 385], [115, 330], [135, 285], [160, 240], [190, 210], [225, 187],
    [300, 140], [380, 100], [465, 72], [530, 66], [600, 68], [660, 76],
    [700, 88], [740, 100], [768, 108], [800, 95], [835, 78], [890, 52],
    [970, 28], [1030, 21], [1090, 28], [1150, 45], [1200, 75], [1250, 125],
    [1290, 190], [1312, 260], [1314, 300], [1308, 350], [1305, 420],
    [1300, 520], [1290, 620], [1280, 725], [1265, 780], [1240, 830],
    [1200, 875], [1150, 910], [1100, 935], [1045, 950], [990, 975],
    [930, 995], [860, 1010], [790, 1018], [720, 1012], [640, 998],
    [560, 975], [500, 963], [460, 965], [420, 982], [370, 1000], [306, 1010],
    [250, 1003], [190, 985], [130, 945], [85, 890], [62, 820], [60, 760],
    [62, 735],
  ];

  // Scale the outline to the current canvas size and build the border path.
  function buildShape() {
    let scaleX = width / SHAPE_SIZE.width;
    let scaleY = height / SHAPE_SIZE.height;

    if (FIT === "contain") scaleX = scaleY = Math.min(scaleX, scaleY);

    const offsetX = (width - SHAPE_SIZE.width * scaleX) / 2;
    const offsetY = (height - SHAPE_SIZE.height * scaleY) / 2;

    shape = SHAPE_POINTS.map(([x, y]) => [x * scaleX + offsetX, y * scaleY + offsetY]);

    const xs = shape.map((point) => point[0]);
    const ys = shape.map((point) => point[1]);
    bounds = {
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minY: Math.min(...ys),
      maxY: Math.max(...ys),
    };

    // Smooth closed curve through the outline points (via segment midpoints).
    const last = shape[shape.length - 1];
    const first = shape[0];

    outlinePath = new Path2D();
    outlinePath.moveTo((last[0] + first[0]) / 2, (last[1] + first[1]) / 2);

    for (let i = 0; i < shape.length; i++) {
      const [x, y] = shape[i];
      const [nextX, nextY] = shape[(i + 1) % shape.length];
      outlinePath.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
    }

    outlinePath.closePath();
  }

  // Ray-casting point-in-polygon test.
  function isInsideShape(x, y) {
    let inside = false;

    for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
      const [xi, yi] = shape[i];
      const [xj, yj] = shape[j];

      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }

    return inside;
  }

  // Inside the shape, and at least `margin` away from its edge.
  function isInsideWithMargin(x, y, margin) {
    if (!isInsideShape(x, y)) return false;

    for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 6) {
      if (!isInsideShape(x + Math.cos(angle) * margin, y + Math.sin(angle) * margin)) {
        return false;
      }
    }

    return true;
  }

  // True if a line between two points stays within the shape.
  function lineStaysInside(x1, y1, x2, y2) {
    return [0.2, 0.4, 0.6, 0.8].every((t) =>
      isInsideShape(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t)
    );
  }

  // Resize the canvas to match its displayed size and generate its nodes.
  function resizeCanvas() {
    const canvasBounds = canvas.getBoundingClientRect();
    const pixelRatio = Math.min(devicePixelRatio || 1, 2);

    width = canvasBounds.width;
    height = canvasBounds.height;

    canvas.width = width * pixelRatio;
    canvas.height = height * pixelRatio;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

    buildShape();

    nodes = Array.from({ length: 1024 }, (_, index) => {
      let x = (bounds.minX + bounds.maxX) / 2;
      let y = (bounds.minY + bounds.maxY) / 2;

      // Pick a random home position that lies inside the shape.
      for (let attempt = 0; attempt < 300; attempt++) {
        const candidateX = bounds.minX + Math.random() * (bounds.maxX - bounds.minX);
        const candidateY = bounds.minY + Math.random() * (bounds.maxY - bounds.minY);

        if (isInsideWithMargin(candidateX, candidateY, EDGE_MARGIN)) {
          x = candidateX;
          y = candidateY;
          break;
        }
      }

      return {
        x,
        y,
        radius: 1 + Math.random() * 1.5,
        phase: Math.random() * 6.28,
        speed: 0.15 + Math.random() * 0.35,
        highlighted: index % 5 === 0,
      };
    });

    positions = nodes.map((node) => ({ x: node.x, y: node.y }));
  }

  // Compute a node's drifting position. If the drift would reach the border,
  // it is scaled back so the node always stays inside.
  function getPosition(node, animate) {
    if (!animate) return { x: node.x, y: node.y };

    const offsetX = Math.sin(time * node.speed * 10 + node.phase) * WOBBLE;
    const offsetY = Math.cos(time * node.speed * 10 + node.phase) * WOBBLE;
    const margin = EDGE_MARGIN + node.radius;

    const x = node.x + offsetX;
    const y = node.y + offsetY;

    if (isInsideWithMargin(x, y, margin)) return { x, y };

    // Bisect for the largest drift (0–1) that still fits inside the shape.
    let low = 0;
    let high = 1;

    for (let i = 0; i < 8; i++) {
      const mid = (low + high) / 2;

      if (isInsideWithMargin(node.x + offsetX * mid, node.y + offsetY * mid, margin)) {
        low = mid;
      } else {
        high = mid;
      }
    }

    const clampedX = node.x + offsetX * low;
    const clampedY = node.y + offsetY * low;

    // Final safety check: if anything is still off, fall back to the home position.
    if (isInsideShape(clampedX, clampedY)) return { x: clampedX, y: clampedY };

    return { x: node.x, y: node.y };
  }

  // Draw the border around the shape.
  function drawOutline() {
    context.save();
    context.lineWidth = OUTLINE_WIDTH;
    context.lineJoin = "round";
    context.strokeStyle = OUTLINE_COLOR;
    context.stroke(outlinePath);
    context.restore();
  }

    // Write a label across the middle of the shape.
  // function drawLabel() {
  //   const text = "AustinLab";
  //   // const font = (size) => `700 ${size}px system-ui, palatino`;
  //   const font = (size) => `700 ${size}px "Palatino Linotype", Palatino, "Book Antiqua", serif`;

  //   context.save();

  //   // Size the text to span 70% of the shape's width.
  //   context.font = font(100);
  //   const targetWidth = (bounds.maxX - bounds.minX) * 0.7;
  //   context.font = font((100 * targetWidth) / context.measureText(text).width);

  //   context.textAlign = "center";
  //   context.textBaseline = "middle";
  //   // context.fillStyle = "#ffffff";
  //   context.fillStyle = "#000000ff";
  //   context.shadowColor = "rgba(254, 254, 254, 0.8)";
  //   context.shadowBlur = 12;
  //   context.fillText(text, (bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2);

  //   context.restore();
  // }

    // Write a stacked label across the middle of the shape.
  function drawLabel() {
    const lines = "Austin\nLab".split("\n");
    const font = (size) => `1000 ${size}px "Palatino Linotype", Palatino, "Book Antiqua", serif`;

    context.save();

    // Size the text so the widest line spans 55% of the shape's width.
    context.font = font(100);
    const widest = Math.max(...lines.map((line) => context.measureText(line).width));
    const size = (130 * (bounds.maxX - bounds.minX) * 0.55) / widest;
    context.font = font(size);

    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#000000ff";
    // context.shadowColor = "#8bd4f8";
    context.shadowColor = "#ffffffff";
    context.shadowBlur = 20;

    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerY = (bounds.minY + bounds.maxY) / 2;
    const lineHeight = size * 1.1;

    lines.forEach((line, i) => {
      const offset = (i - (lines.length - 1) / 2) * lineHeight;
      context.fillText(line, centerX, centerY + offset);
    });

    context.restore();
  }

  // Draw the border, the nodes, and faint lines connecting nearby pairs.
  function drawNetwork(animate) {
    context.clearRect(0, 0, width, height);

    if (animate) time += 0.014;

    // drawOutline();

    nodes.forEach((node, index) => {
      positions[index] = getPosition(node, animate);
    });

    const connectionLimit = Math.min(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) * 0.15;

    context.lineWidth = 1;

    nodes.forEach((node, index) => {
      const { x, y } = positions[index];

      for (let nextIndex = index + 1; nextIndex < nodes.length; nextIndex++) {
        const { x: nextX, y: nextY } = positions[nextIndex];
        const distance = Math.hypot(x - nextX, y - nextY);

        if (distance < connectionLimit && lineStaysInside(x, y, nextX, nextY)) {
          context.beginPath();
          context.moveTo(x, y);
          context.lineTo(nextX, nextY);
          context.strokeStyle = `rgba(100, 180, 205, ${0.15 * (1 - distance / connectionLimit)})`;
          context.stroke();
        }
      }

      context.beginPath();
      context.arc(x, y, node.radius, 0, Math.PI * 2);
      context.fillStyle = node.highlighted ? "#9c83ff" : "#5cebd0" ;
      context.fill();
    });

    drawLabel();

    if (animate) {
      animationFrame = requestAnimationFrame(() => drawNetwork(true));
    }
  }

  function stopAnimation() {
    if (animationFrame) cancelAnimationFrame(animationFrame);
    animationFrame = null;
  }

  function startAnimation() {
    stopAnimation();
    drawNetwork(!reducedMotion.matches);
  }

  resizeCanvas();
  startAnimation();

  window.addEventListener("resize", () => {
    resizeCanvas();
    startAnimation();
  });

  reducedMotion.addEventListener?.("change", startAnimation);
})();