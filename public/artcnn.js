/* ArtCNN v1.6.2 WebGL2 MRT adapter. Author weights remain in kernels.json. */
(()=>{
 const vertex=`#version 300 es
 void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`;
 const header='#version 300 es\nprecision highp float;precision highp int;';
 let kernels;
 const load=()=>kernels ||=fetch('/vendor/artcnn/kernels.json').then(r=>{if(!r.ok)throw Error('ArtCNN 权重读取失败');return r.json()});
 const yieldFrame=()=>new Promise(r=>requestAnimationFrame(r));
 class Upscaler{
  static async create(source,canvas,level='c16',progress=()=>{}){const data=await load(),self=new Upscaler(source,canvas,level,data.variants[level.startsWith('c32')?'32':'16']);try{await self.build(progress);return self}catch(e){self.detachSource();self.gl?.getExtension('WEBGL_lose_context')?.loseContext();throw e}}
  constructor(source,canvas,level,kernel){this.source=source;this.canvas=canvas;this.level=level;this.kernel=kernel;this.programs=[];this.textures=[];this.frames=[];this.rounds=[];this.gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:true,antialias:false,preserveDrawingBuffer:true});const gl=this.gl;if(!gl||!gl.getExtension('EXT_color_buffer_float'))throw Error('ArtCNN 需要 WebGL2 浮点渲染支持');this.w=source.videoWidth||source.width;this.h=source.videoHeight||source.height;this.scale=level.endsWith('4x')?4:2;canvas.width=this.w*this.scale;canvas.height=this.h*this.scale;if(canvas.width>gl.getParameter(gl.MAX_TEXTURE_SIZE)||canvas.height>gl.getParameter(gl.MAX_TEXTURE_SIZE))throw Error('ArtCNN 输出尺寸超出显卡能力');gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);this.vao=gl.createVertexArray();gl.bindVertexArray(this.vao);this.queryExt=gl.getExtension('EXT_disjoint_timer_query_webgl2');this.gpuMs=null;}
  program(code){const gl=this.gl,compile=(type,text)=>{const shader=gl.createShader(type);gl.shaderSource(shader,text);gl.compileShader(shader);if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){const error=gl.getShaderInfoLog(shader);gl.deleteShader(shader);throw Error('ArtCNN 编译失败：'+error)}return shader},v=compile(gl.VERTEX_SHADER,vertex),f=compile(gl.FRAGMENT_SHADER,code),p=gl.createProgram();gl.attachShader(p,v);gl.attachShader(p,f);gl.linkProgram(p);gl.deleteShader(v);gl.deleteShader(f);if(!gl.getProgramParameter(p,gl.LINK_STATUS)){const e=gl.getProgramInfoLog(p);gl.deleteProgram(p);throw Error('ArtCNN 链接失败：'+e)}this.programs.push(p);return p;}
  texture(w,h,float=true){const g=this.gl,t=g.createTexture();g.bindTexture(g.TEXTURE_2D,t);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,float?g.NEAREST:g.LINEAR);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MAG_FILTER,float?g.NEAREST:g.LINEAR);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_S,g.CLAMP_TO_EDGE);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_T,g.CLAMP_TO_EDGE);g.texImage2D(g.TEXTURE_2D,0,float?g.RGBA16F:g.RGBA8,w,h,0,g.RGBA,float?g.HALF_FLOAT:g.UNSIGNED_BYTE,null);this.textures.push(t);return t;}
  framebuffer(textures){const g=this.gl,f=g.createFramebuffer();g.bindFramebuffer(g.FRAMEBUFFER,f);textures.forEach((t,i)=>g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0+i,g.TEXTURE_2D,t,0));g.drawBuffers(textures.map((_,i)=>g.COLOR_ATTACHMENT0+i));if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)throw Error('ArtCNN 浮点缓冲不可用');this.frames.push(f);return f;}
  async build(progress){
   const g=this.gl;this.input=this.texture(this.w,this.h,false);
   this.luma=this.program(header+`uniform sampler2D source;out vec4 color;void main(){vec4 c=texelFetch(source,ivec2(gl_FragCoord.xy),0);vec3 rgb=c.a>0.004?clamp(c.rgb/c.a,0.,1.):vec3(0.);color=vec4(dot(rgb,vec3(.2126,.7152,.0722)),0,0,1);}`);
   this.finish=this.program(header+`uniform sampler2D source,network;uniform ivec2 uSize;out vec4 color;void main(){ivec2 p=ivec2(gl_FragCoord.xy),q=p/2,sub=p%2;vec4 n=texelFetch(network,q,0);float y=clamp(n[sub.y*2+sub.x],0.,1.);vec4 c=texture(source,gl_FragCoord.xy/(vec2(uSize)*2.));vec3 rgb=c.a>0.004?clamp(c.rgb/c.a,0.,1.):vec3(0.);float old=dot(rgb,vec3(.2126,.7152,.0722));vec3 outRgb=clamp(rgb+vec3(y-old),0.,1.);color=vec4(outRgb*c.a,c.a);}`);
   const programs=[];let n=0;for(const layer of this.kernel.layers){const passes=[];for(const pass of layer.passes){progress('正在编译 ArtCNN · '+(++n)+' / '+this.kernel.layers.reduce((s,l)=>s+l.passes.length,0));await yieldFrame();passes.push({...pass,program:this.program(pass.code)})}programs.push({...layer,passes})}
   this.compiledPrograms=programs;
   this.allocateRounds();
  }
  allocateRounds(){
   const g=this.gl,programs=this.compiledPrograms;if(!programs)return;
   this.frames.forEach(f=>g.deleteFramebuffer(f));this.textures.forEach(t=>g.deleteTexture(t));
   this.frames=[];this.textures=[];this.rounds=[];
   this.input=this.texture(this.w,this.h,false);
   for(let round=0;round<(this.scale===4?2:1);round++){const w=this.w*2**round,h=this.h*2**round,dict={LUMA:[this.texture(w,h)]},lumaFB=this.framebuffer(dict.LUMA),passes=[];for(const layer of programs){const targets=Array.from({length:layer.outputs},()=>this.texture(w,h));dict[layer.save]=targets;for(const pass of layer.passes)passes.push({...pass,frame:this.framebuffer(targets.slice(pass.begin,pass.begin+pass.count)),inputs:pass.samplers.map(name=>{const split=name.lastIndexOf('_');return dict[name.slice(0,split)][Number(name.slice(split+1))]})})}const result=round===0&&this.scale===4?this.texture(w*2,h*2,false):null;this.rounds.push({w,h,lumaFB,passes,network:dict.conv2d_6[0],result,frame:result?this.framebuffer([result]):null})}
   g.bindFramebuffer(g.FRAMEBUFFER,null);g.bindTexture(g.TEXTURE_2D,null);
  }
  adjustCanvasSize(){
   const nw=this.source.videoWidth||this.source.width,nh=this.source.videoHeight||this.source.height;
   if(!nw||!nh||(nw===this.w&&nh===this.h))return false;
   const g=this.gl;if(!g||g.isContextLost())return false;
   const outW=nw*this.scale,outH=nh*this.scale,maxTex=g.getParameter(g.MAX_TEXTURE_SIZE);
   if(outW>maxTex||outH>maxTex)return false;
   this.w=nw;this.h=nh;this.canvas.width=outW;this.canvas.height=outH;
   this.allocateRounds();return true;
  }
  draw(p,frame,w,h,inputs,names,sizeValue=[w,h]){const g=this.gl;g.bindFramebuffer(g.FRAMEBUFFER,frame);g.viewport(0,0,w,h);g.useProgram(p);const size=g.getUniformLocation(p,'uSize');if(size)g.uniform2i(size,...sizeValue);inputs.forEach((t,i)=>{g.activeTexture(g.TEXTURE0+i);g.bindTexture(g.TEXTURE_2D,t);g.uniform1i(g.getUniformLocation(p,names[i]),i)});g.drawArrays(g.TRIANGLES,0,3);}
  upscale({dropIfBusy=false}={}){const g=this.gl;if(g.isContextLost())throw Error('ArtCNN 显卡上下文丢失');this.adjustCanvasSize();if(this.fence){const state=g.clientWaitSync(this.fence,0,0);if(dropIfBusy&&state===g.TIMEOUT_EXPIRED){this.skipped=(this.skipped||0)+1;return false}g.deleteSync(this.fence);this.fence=null}if(this.query&&g.getQueryParameter(this.query,g.QUERY_RESULT_AVAILABLE)){if(!g.getParameter(this.queryExt.GPU_DISJOINT_EXT))this.gpuMs=g.getQueryParameter(this.query,g.QUERY_RESULT)/1e6;g.deleteQuery(this.query);this.query=null}if(!this.query&&this.queryExt){this.query=g.createQuery();g.beginQuery(this.queryExt.TIME_ELAPSED_EXT,this.query);this.queryOpen=true}
   g.bindVertexArray(this.vao);g.activeTexture(g.TEXTURE0);g.bindTexture(g.TEXTURE_2D,this.input);g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL,true);g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);g.texSubImage2D(g.TEXTURE_2D,0,0,0,g.RGBA,g.UNSIGNED_BYTE,this.source);let source=this.input;
   for(const r of this.rounds){this.draw(this.luma,r.lumaFB,r.w,r.h,[source],['source']);for(const p of r.passes)this.draw(p.program,p.frame,r.w,r.h,p.inputs,p.samplers);this.draw(this.finish,r.frame,r.w*2,r.h*2,[source,r.network],['source','network'],[r.w,r.h]);if(r.result)source=r.result}
   if(this.queryOpen){g.endQuery(this.queryExt.TIME_ELAPSED_EXT);this.queryOpen=false}this.fence=g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE,0);g.flush();return true;
  }
  metrics(){return{gpuMs:this.gpuMs,skipped:this.skipped||0}}
  detachSource(){const g=this.gl;if(!g)return;if(this.fence)g.deleteSync(this.fence);if(this.query)g.deleteQuery(this.query);this.frames.forEach(t=>g.deleteFramebuffer(t));this.textures.forEach(t=>g.deleteTexture(t));this.programs.forEach(p=>g.deleteProgram(p));g.deleteVertexArray(this.vao);this.frames=[];this.textures=[];this.programs=[];}
 }
 window.ArtCNN={Upscaler};
})();
