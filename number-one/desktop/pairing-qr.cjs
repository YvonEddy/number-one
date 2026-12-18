const QRCode=require("./qr-vendor");

module.exports=function pairingQr(value) {
  const code=new QRCode(2,0);
  code.addData(value);
  code.make();
  const modules=code.getModuleCount();
  const size=modules+8;
  const marks=[];
  for (let y=0;y<modules;y++) for (let x=0;x<modules;x++) {
    if (code.isDark(y,x)) marks.push("M"+(x+4)+" "+(y+4)+"h1v1h-1z");
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+size+' '+size+'" shape-rendering="crispEdges">'+
    '<path fill="white" d="M0 0h'+size+'v'+size+'H0z"/><path d="'+marks.join("")+'"/></svg>';
};
