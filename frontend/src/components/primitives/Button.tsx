import type {ButtonHTMLAttributes} from 'react';
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'icon' | 'quiet' | 'cloud-write' | 'danger';
export function Button({variant='ghost',className='',reason,...props}:ButtonHTMLAttributes<HTMLButtonElement>&{variant?:ButtonVariant;reason?:string}) {
  const normalized = variant === 'quiet' ? 'ghost' : variant;
  return <button type="button" {...props} className={`button ${normalized} ${className}`.trim()} title={props.disabled?(reason||props.title):props.title}/>;
}
