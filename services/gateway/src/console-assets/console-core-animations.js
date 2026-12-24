/**
 * 登录页与仪表盘入场/刷新动效控制。
 */
export function registerConsoleAnimations(ctx) {
  const {
    elements,
  } = ctx;

  let loginIntroAnimations = [];

  let loginAmbientAnimations = [];


  // 动效只使用原生 Web Animations API 增强关键过渡；浏览器不支持或用户要求减少动态时，页面保持完整静态可用。
  function prefersReducedMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }


  function canAnimate() {
    return !prefersReducedMotion()
      && typeof Element !== "undefined"
      && typeof Element.prototype.animate === "function";
  }


  function animateElements(targets, keyframes, options = {}) {
    if (!canAnimate()) {
      return [];
    }
    const list = targets instanceof Element
      ? [targets]
      : Array.from(targets || []).filter((item) => item instanceof HTMLElement);
    const {
      stagger = 0,
      delay = 0,
      transformOrigin,
      ...effectOptions
    } = options;
    const animations = [];
    list.forEach((element, index) => {
      if (transformOrigin) {
        element.style.transformOrigin = transformOrigin;
      }
      const animation = element.animate(keyframes, {
        ...effectOptions,
        delay: delay + stagger * index,
      });
      animations.push(animation);
    });
    return animations;
  }


  function clearLoginAnimationStyles() {
    const targets = new Set([
      elements.loginForm,
      elements.loginView.querySelector(".login-brand-mark"),
      ...elements.loginView.querySelectorAll("[data-login-animate], .login-signal-pulse, .login-signal-node"),
    ]);
    for (const target of targets) {
      if (!(target instanceof HTMLElement)) {
        continue;
      }
      target.style.removeProperty("opacity");
      target.style.removeProperty("visibility");
      target.style.removeProperty("transform");
    }
  }


  function stopLoginAnimations() {
    for (const animation of loginIntroAnimations) {
      animation.cancel();
    }
    for (const animation of loginAmbientAnimations) {
      animation.cancel();
    }
    loginIntroAnimations = [];
    loginAmbientAnimations = [];
    clearLoginAnimationStyles();
  }


  function runLoginAnimation() {
    stopLoginAnimations();
    if (!canAnimate() || document.hidden || !document.body.classList.contains("login-active")) {
      return;
    }

    const introTargets = elements.loginView.querySelectorAll("[data-login-animate]");
    const easeOut = "cubic-bezier(0.22, 1, 0.36, 1)";
    loginIntroAnimations = [
      ...animateElements(
        elements.loginForm,
        [
          { opacity: 0, transform: "translateY(14px)" },
          { opacity: 1, transform: "translateY(0)" },
        ],
        { duration: 320, easing: easeOut, fill: "backwards" },
      ),
      ...animateElements(
        elements.loginView.querySelector(".login-brand-mark"),
        [
          { opacity: 0, transform: "scale(0.92)" },
          { opacity: 1, transform: "scale(1)" },
        ],
        { duration: 280, delay: 40, easing: easeOut, fill: "backwards" },
      ),
      ...animateElements(
        introTargets,
        [
          { opacity: 0, transform: "translateY(8px)" },
          { opacity: 1, transform: "translateY(0)" },
        ],
        { duration: 240, delay: 60, stagger: 30, easing: easeOut, fill: "backwards" },
      ),
    ];

    loginAmbientAnimations = [
      ...animateElements(
        elements.loginView.querySelectorAll(".login-signal-pulse"),
        [
          { opacity: 0, transform: "translateX(-180%)" },
          { opacity: 0.78, transform: "translateX(1600%)" },
        ],
        { duration: 6800, stagger: 1050, easing: "linear", iterations: Infinity },
      ),
      ...animateElements(
        elements.loginView.querySelectorAll(".login-signal-node"),
        [
          { opacity: 0.34, transform: "scale(0.92)" },
          { opacity: 0.82, transform: "scale(1.08)" },
        ],
        {
          duration: 2200,
          stagger: 220,
          easing: "ease-in-out",
          direction: "alternate",
          iterations: Infinity,
        },
      ),
    ];
  }


  function syncLoginAnimationVisibility() {
    const shouldRun = document.body.classList.contains("login-active") && !document.hidden;
    if (!shouldRun) {
      stopLoginAnimations();
      return;
    }
    if (loginAmbientAnimations.length === 0) {
      runLoginAnimation();
      return;
    }
    for (const animation of loginIntroAnimations) {
      animation.play();
    }
    for (const animation of loginAmbientAnimations) {
      animation.play();
    }
  }


  function runIntroAnimation() {
    if (!canAnimate()) {
      return;
    }

    const activeSection = elements.viewSections.find((section) => !section.hidden && !section.classList.contains("legacy-section"));
    const activeCards = Array.from(activeSection?.querySelectorAll("[data-animate='card']") || []).slice(0, 12);
    const easeOut = "cubic-bezier(0.22, 1, 0.36, 1)";
    animateElements(
      activeCards,
      [
        { transform: "translateY(8px)" },
        { transform: "translateY(0)" },
      ],
      { duration: 240, stagger: 20, easing: easeOut },
    );

    animateElements(
      activeSection?.querySelectorAll(".trend-bar-fill") || [],
      [
        { transform: "scaleY(0.18)" },
        { transform: "scaleY(1)" },
      ],
      {
        duration: 520,
        delay: 180,
        stagger: 18,
        transformOrigin: "bottom",
        easing: "cubic-bezier(0.16, 1, 0.3, 1)",
      },
    );
  }


  function runRefreshAnimation() {
    if (!canAnimate()) {
      return;
    }

    const easeOut = "cubic-bezier(0.22, 1, 0.36, 1)";
    animateElements(
      document.querySelectorAll(".hero-token"),
      [
        { transform: "scale(0.985)" },
        { transform: "scale(1)" },
      ],
      { duration: 360, easing: easeOut },
    );
    animateElements(
      document.querySelectorAll(".trend-bar-fill"),
      [
        { transform: "scaleY(0.72)" },
        { transform: "scaleY(1)" },
      ],
      { duration: 420, stagger: 15, transformOrigin: "bottom", easing: easeOut },
    );
    animateElements(
      document.querySelectorAll(".segment.used"),
      [
        { transform: "scaleY(0.72)" },
        { transform: "scaleY(1)" },
      ],
      { duration: 340, stagger: 6, transformOrigin: "bottom", easing: easeOut },
    );
  }
  Object.assign(ctx, {
    prefersReducedMotion,
    canAnimate,
    animateElements,
    clearLoginAnimationStyles,
    stopLoginAnimations,
    runLoginAnimation,
    syncLoginAnimationVisibility,
    runIntroAnimation,
    runRefreshAnimation,
  });
}
