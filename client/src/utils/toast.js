(function(){
  const W = window; if (W.$toast) return;
  const wrap = document.createElement('div');
  wrap.className = 'mini-toast-wrap';
  document.addEventListener('DOMContentLoaded', ()=> document.body.appendChild(wrap));

  function push(type, text, ms=2200){
    const el = document.createElement('div');
    el.className = `mini-toast ${type}`;
    el.innerHTML = `<i class="t-badge"></i><div class="t-text">${text}</div><button aria-label="close">×</button>`;
    wrap.appendChild(el);
    // 进场
    requestAnimationFrame(()=> el.classList.add('show'));
    // 关闭
    const remove = () => { el.classList.remove('show'); setTimeout(()=>el.remove(),180); }
    el.querySelector('button').onclick = remove;
    setTimeout(remove, ms);
  }
  W.$toast = {
    success: (t,ms)=>push('success',t,ms),
    error:   (t,ms)=>push('error',t,ms),
    warning: (t,ms)=>push('warning',t,ms),
    info:    (t,ms)=>push('info',t,ms),
  };
})();
