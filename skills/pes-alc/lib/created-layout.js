/* Browser-side layout for PES-ALC created terminal crops (inlined into HTML).
 * Measures the real terminal window after fonts settle, fits a wallpaper scene
 * around it, places it off-centre, then crops every edge randomly without ever
 * cutting into the measured transcript box.
 * Sets document.title to PESALC_MEASURE <w> <h> PESALC_INFO <encoded JSON>. */
(function () {
  'use strict'
  var plan = window.__PES_ALC_PLAN__
  if (!plan) return
  var settled = false

  function finalize() {
    if (settled) return
    settled = true
    var L = plan.layout
    var frame = document.getElementById('frame')
    var desktop = document.getElementById('desktop')
    var win = document.getElementById('created-window')
    if (!frame || !desktop || !win) return
    var wr = win.getBoundingClientRect()
    var winW = Math.ceil(wr.width)
    var winH = Math.ceil(wr.height)

    // Fit a wallpaper scene around the measured terminal window.
    var displayW = Math.round(winW / L.widthRatio)
    if (winW > displayW * 0.93) displayW = Math.ceil(winW / 0.93) + 2
    displayW = Math.max(displayW, winW + 24, 320)
    // If wrapping or many lines make the terminal taller than planned, grow only
    // the display height. Never multiply a tall window into an ever-wider display:
    // the terminal keeps its seeded share of frame width at any transcript length.
    var displayH = Math.max(Math.round(displayW / L.aspect), winH + 64, 240)

    var edge = 12
    var slackW = Math.max(0, displayW - winW - edge * 2)
    var slackH = Math.max(0, displayH - winH - edge * 2)
    var winX = Math.round(edge + slackW * L.xFraction)
    var winY = Math.round(edge + slackH * L.yFraction)

    desktop.style.width = displayW + 'px'
    desktop.style.height = displayH + 'px'
    win.style.left = winX + 'px'
    win.style.top = winY + 'px'

    // Independent crop fraction per edge. The window stays whole (titlebar and
    // transcript included) and at least a 4px wallpaper sliver remains per edge;
    // cropping only varies how much wallpaper peeks around the terminal.
    var maxCropL = Math.max(0, winX - 4)
    var maxCropR = Math.max(0, displayW - (winX + winW) - 4)
    var maxCropT = Math.max(0, winY - 4)
    var maxCropB = Math.max(0, displayH - (winY + winH) - 4)
    var crop = {
      left: Math.round(maxCropL * L.region.left),
      right: Math.round(maxCropR * L.region.right),
      top: Math.round(maxCropT * L.region.top),
      bottom: Math.round(maxCropB * L.region.bottom)
    }
    var shotW = displayW - crop.left - crop.right
    var shotH = displayH - crop.top - crop.bottom

    desktop.style.left = (-crop.left) + 'px'
    desktop.style.top = (-crop.top) + 'px'
    frame.style.width = shotW + 'px'
    frame.style.height = shotH + 'px'
    document.body.style.width = shotW + 'px'
    document.body.style.height = shotH + 'px'
    document.documentElement.style.width = shotW + 'px'
    document.documentElement.style.height = shotH + 'px'

    var info = {
      viewport: { width: shotW, height: shotH, displayWidth: displayW, displayHeight: displayH },
      window: { x: winX, y: winY, width: winW, height: winH },
      crop: crop,
      dpr: L.dpr,
      framing: plan.framing
    }
    document.title = 'PESALC_MEASURE ' + shotW + ' ' + shotH + ' PESALC_INFO ' + encodeURIComponent(JSON.stringify(info))
  }

  function run() {
    finalize()
  }
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(run, run)
  } else {
    window.addEventListener('load', run)
  }
  window.addEventListener('load', function () { setTimeout(run, 15) })
  setTimeout(run, 40)
})();
