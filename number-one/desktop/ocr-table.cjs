const sharp=require("sharp");

function extremeLine(pixels,width,height,vertical,far) {
  const span=vertical?width:height;
  const run=vertical?height:width;
  const points=[];
  for (let y=2;y<height-2;y++) for (let x=2;x<width-2;x++) {
    const i=y*width+x;
    const a=vertical?x:y,b=vertical?y:x;
    if (b<run*.16||b>run*.86) continue;
    const axis=vertical?1:width, side=vertical?width:1;
    const gradient=Math.abs(pixels[i+axis]-pixels[i-axis]);
    if (gradient>=37 && gradient>Math.abs(pixels[i+side]-pixels[i-side])*1.4) points.push([a,b,Math.min(100,gradient)]);
  }
  const result=[];
  for (let step=-23;step<=23;step++) {
    const slope=step*.01;
    const bins=new Float64Array(span);
    for (const [a,b,weight] of points) {
      const center=Math.round(a-slope*(b-run*.5));
      if (center>=0&&center<span) bins[center]+=weight;
    }
    for (let j=2;j<span-2;j++) {
      const position=j/span;
      if (far?position<.72||position>.98:position<.025||position>(vertical?.27:.30)) continue;
      const score=bins[j]+(bins[j-1]+bins[j+1])*.55;
      if (score<run*12) continue;
      result.push({slope,intercept:j-slope*run*.5,score,position});
    }
  }
  const peak=Math.max(0,...result.map(line=>line.score));
  const ranked=result.filter(line=>line.score>=peak*.63).sort((a,b)=>
    far?b.position-a.position||b.score-a.score:a.position-b.position||b.score-a.score);
  if (!ranked.length) return null;
  const edge=ranked[0].position;
  return ranked.filter(line=>Math.abs(line.position-edge)<.032).sort((a,b)=>b.score-a.score)[0];
}

function intersect(vertical,horizontal,width,height) {
  const x=(vertical.intercept+vertical.slope*horizontal.intercept)/(1-vertical.slope*horizontal.slope);
  return [x/width,(horizontal.intercept+horizontal.slope*x)/height];
}

function paperPoint(corners,u,v) {
  const [[x0,y0],[x1,y1],[x2,y2],[x3,y3]]=corners;
  const dx1=x1-x3,dx2=x2-x3,dy1=y1-y3,dy2=y2-y3;
  const determinant=dx1*dy2-dx2*dy1;
  if (Math.abs(determinant)<.00001) return [u,v];
  const dx3=x0-x1-x2+x3,dy3=y0-y1-y2+y3;
  const a=(dx3*dy2-dx2*dy3)/determinant,b=(dx1*dy3-dx3*dy1)/determinant;
  const scale=1+a*u+b*v;
  return [(x0+(x1-x0+a*x1)*u+(x2-x0+b*x2)*v)/scale,
    (y0+(y1-y0+a*y1)*u+(y2-y0+b*y2)*v)/scale];
}

async function rectify(image) {
  const sample=await sharp(image).resize({width:540,height:690,fit:"inside"}).greyscale().raw().toBuffer({resolveWithObject:true});
  const {width,height}=sample.info;
  const lines=[extremeLine(sample.data,width,height,true,false),extremeLine(sample.data,width,height,true,true),
    extremeLine(sample.data,width,height,false,false),extremeLine(sample.data,width,height,false,true)];
  if (lines.some(line=>!line)) return null;
  const [left,right,top,bottom]=lines;
  const corners=[intersect(left,top,width,height),intersect(right,top,width,height),
    intersect(left,bottom,width,height),intersect(right,bottom,width,height)];
  if (corners.some(point=>point.some(axis=>axis<-.09||axis>1.09))) return null;
  if (corners[1][0]-corners[0][0]<.48||corners[3][0]-corners[2][0]<.48||
      corners[2][1]-corners[0][1]<.57||corners[3][1]-corners[1][1]<.57) return null;
  const raw=await sharp(image).removeAlpha().toColourspace("srgb").raw().toBuffer({resolveWithObject:true});
  const w=1820,h=2580;
  const pixels=Buffer.alloc(w*h*3,255);
  // Leave a white margin so OCR does not group the outer grid with text.
  const margin=.018;
  const mapping=[
    paperPoint(corners,-margin,-margin),paperPoint(corners,1+margin,-margin),
    paperPoint(corners,-margin,1.082),paperPoint(corners,1+margin,1.082),
  ];
  const [[x0,y0],[x1,y1],[x2,y2],[x3,y3]]=mapping;
  const dx1=x1-x3,dx2=x2-x3,dy1=y1-y3,dy2=y2-y3,d=dx1*dy2-dx2*dy1;
  const dx3=x0-x1-x2+x3,dy3=y0-y1-y2+y3;
  const a=(dx3*dy2-dx2*dy3)/d,b=(dx1*dy3-dx3*dy1)/d;
  const transform=[x0,x1-x0+a*x1,x2-x0+b*x2,y0,y1-y0+a*y1,y2-y0+b*y2,a,b];
  for (let y=0;y<h;y++) {
    const v=(y+.5)/h;
    for (let x=0;x<w;x++) {
      const u=(x+.5)/w, scale=1+a*u+b*v;
      const sx=Math.floor((transform[0]+transform[1]*u+transform[2]*v)/scale*raw.info.width);
      const sy=Math.floor((transform[3]+transform[4]*u+transform[5]*v)/scale*raw.info.height);
      if (sx<0||sy<0||sx>=raw.info.width||sy>=raw.info.height) continue;
      const src=(sy*raw.info.width+sx)*3,i=(y*w+x)*3;
      pixels[i]=raw.data[src]; pixels[i+1]=raw.data[src+1]; pixels[i+2]=raw.data[src+2];
    }
  }
  return {corners:mapping,transform,image:await sharp(pixels,{raw:{width:w,height:h,channels:3}}).png().toBuffer()};
}

module.exports={rectify};
