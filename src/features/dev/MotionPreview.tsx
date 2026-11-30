import {useEffect,useRef,useState} from 'react';
import {BrandActivity,Card,Heading} from '../../shared/ui';

const examples=[
  {label:'Cargando datos…',button:'Probar carga'},
  {label:'Guardando datos…',button:'Probar guardado'},
  {label:'Sincronizando…',button:'Probar sincronización'},
] as const;

export default function MotionPreview(){
  const [active,setActive]=useState(false);
  const [label,setLabel]=useState('');
  const timer=useRef<number|undefined>(undefined);
  useEffect(()=>()=>{if(timer.current!==undefined)window.clearTimeout(timer.current);},[]);

  function preview(nextLabel:string){
    if(timer.current!==undefined)window.clearTimeout(timer.current);
    setLabel(`Demostración local · ${nextLabel}`);
    setActive(true);
    timer.current=window.setTimeout(()=>{setActive(false);timer.current=undefined;},2600);
  }

  return <main className="page page-narrow stack">
    <Heading title="Previsualización local del movimiento">Indicador MAIFD durante una operación y desaparición al terminar.</Heading>
    <Card className="stack">
      <p>Esta página es solo para desarrollo local. Los botones muestran el efecto durante 2,6 segundos; no llaman al backend, no envían formularios ni escriben datos.</p>
      <div className="row" aria-label="Elegir demostración">
        {examples.map(({label:exampleLabel,button})=><button key={exampleLabel} type="button" className="btn btn-secondary" onClick={()=>preview(exampleLabel)}>{button}</button>)}
      </div>
      <BrandActivity active={active} label={label}/>
      <p className="muted">Para movimiento reducido, el mismo estado aparece con el logotipo fijo.</p>
    </Card>
  </main>;
}
