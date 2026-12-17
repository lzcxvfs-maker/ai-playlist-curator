export function SegmentedControl<T extends string>({label,value,options,onChange,disabled=false}:{label:string;value:T;options:{value:T;label:string}[];onChange:(value:T)=>void;disabled?:boolean}) {
  return <div className="segmented" role="group" aria-label={label}>{options.map(option=><button type="button" key={option.value} disabled={disabled} aria-pressed={value===option.value} onClick={()=>onChange(option.value)}>{option.label}</button>)}</div>;
}
