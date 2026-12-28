// Two synthetic pages per fixture. No external input, PDF metadata or embedded scripts.
export function classPdfs(){
  return Array.from({length:60},(_,i)=>{
    const id='T'+String(i+1).padStart(2,'0');
    const answers=[String(38+i%10),'5 × 3 = '+[15,16,14][Math.floor(i/20)]+(Math.floor(i/10)%2?'':' cm²')];
    const parts=[],offsets=[0];
    let length=0;
    function put(value){parts.push(value);length+=value.length;}
    function object(n){offsets[n]=length;put(n+' 0 obj\n');}
    put('%PDF-1.4\n');
    object(1);put('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    object(2);put('<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>\nendobj\n');
    answers.forEach((answer,j)=>{
      const canvas=document.createElement('canvas');canvas.width=810;canvas.height=990;
      const c=canvas.getContext('2d');
      c.fillStyle='white';c.fillRect(0,0,810,990);
      c.fillStyle='#365267';c.font='32px Arial';c.fillText('SYNTHETIC  /  '+id+'  /  '+(j+1)+' of 2',48,91);
      c.font='bold 42px Arial';c.fillText('Question '+(j+1),50,355);
      c.strokeStyle='#a7b7ce';c.strokeRect(40,400,730,220);
      c.fillStyle='#17356e';c.font='italic 66px "Segoe Print", Arial';c.fillText(answer,66,540,680);
      c.font='28px Arial';c.fillText('SYNTHETIC TEST ONLY',50,910);
      const bytes=Uint8Array.from(atob(canvas.toDataURL('image/jpeg',.93).split(',')[1]),x=>x.charCodeAt(0));
      canvas.width=canvas.height=0;
      const n=3+3*j;
      object(n);put('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 270 330] /Resources << /XObject << /Img '+(n+1)+' 0 R >> >> /Contents '+(n+2)+' 0 R >>\nendobj\n');
      object(n+1);put('<< /Type /XObject /Subtype /Image /Width 810 /Height 990 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+bytes.length+' >>\nstream\n');
      put(bytes);put('\nendstream\nendobj\n');
      const stream='q 270 0 0 330 0 0 cm /Img Do Q\n';
      object(n+2);put('<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream\nendobj\n');
    });
    const start=length;
    put('xref\n0 9\n0000000000 65535 f \n');
    for(const n of offsets.slice(1))put(String(n).padStart(10,'0')+' 00000 n \n');
    put('trailer\n<< /Size 9 /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n');
    return new File(parts,[id,'_p1.pdf'].join(''),{type:'application/pdf'});
  });
}
