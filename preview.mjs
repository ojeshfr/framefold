// Coalesces preview requests to one draw per animation frame, never more than one at a time.
// A finished frame is shown even if newer edits are already waiting, so a continuous drag stays live.
// Only invalidate() (another file, workspace or comparison view) throws an in-flight frame away.
export function createPreview({snapshot,draw,publish,fail,release=()=>{},schedule=callback=>requestAnimationFrame(callback)}){
  let generation=0,pending=false,scheduled=false,running=false,waiting=[];
  function queue(){
    if(scheduled||running)return;
    scheduled=true;
    let entered=false,canceled=false;
    try { schedule(()=>{if(canceled)return;entered=true;return run();}); }
    catch(error) { if(!entered){canceled=true;scheduled=false;} throw error; }
  }
  async function run(){
    scheduled=false;running=true;pending=false;
    const started=generation;
    let job,surface;
    try{
      job=snapshot();
      if(job){
        surface=await draw(job);
        if(started===generation)publish(job,surface);
      }
    }catch(error){
      if(started===generation)fail(job,error);
    }finally{
      let cleanupFailed=false,cleanupError;
      try {
        if(surface)release(surface);
      } catch(error) {
        cleanupFailed=true;cleanupError=error;
      } finally {
        running=false;
        waiting.splice(0).forEach(resolve=>resolve());
        if(pending){
          try { queue(); }
          catch(error){
            if(cleanupFailed)throw new AggregateError([cleanupError,error],'Preview cleanup and scheduling failed.');
            throw error;
          }
        }
      }
      if(cleanupFailed)throw cleanupError;
    }
  }
  return {
    request(){pending=true;queue();},
    invalidate(){generation++;},
    busy:()=>running,
    // Resolves once no draw is touching a source.
    idle:()=>running?new Promise(resolve=>waiting.push(resolve)):Promise.resolve()
  };
}
